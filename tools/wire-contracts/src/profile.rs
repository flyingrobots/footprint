use std::{
    collections::{BTreeMap, BTreeSet},
    process::Command,
};

use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::Value;
use wesley_core::{SchemaDirectiveApplication, SemanticProfile};
use wesley_ir::{SemanticProfileId, TypeKind, WesleyIR};

pub const PROFILE: &str = "footprint.wire-contracts/v1";

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Document {
    pub id: String,
    pub title: String,
    pub description: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ContractAnnotation {
    document: Document,
    rule: Option<Rule>,
    #[serde(default)]
    definitions: Vec<Definition>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Definition {
    pub name: String,
    pub rule: Rule,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WireAnnotation {
    required: bool,
    rule: Rule,
}

#[derive(Clone, Copy, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Kind {
    String,
    Integer,
    Number,
    Boolean,
    Null,
    Array,
    Object,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Format {
    Uri,
    DateTime,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
enum MatchMode {
    EcmascriptUnicodeSearch,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Pattern {
    pub source: String,
    mode: MatchMode,
}

impl Pattern {
    pub fn flags(&self) -> &'static str {
        match self.mode {
            MatchMode::EcmascriptUnicodeSearch => "u",
        }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Literal {
    pub text: Option<String>,
    pub number: Option<serde_json::Number>,
    pub flag: Option<bool>,
    #[serde(rename = "nullValue")]
    pub null_value: Option<bool>,
}

impl Literal {
    pub fn json(&self) -> Value {
        match (&self.text, &self.number, self.flag) {
            (Some(text), _, _) => Value::String(text.clone()),
            (_, Some(number), _) => Value::Number(number.clone()),
            (_, _, Some(flag)) => Value::Bool(flag),
            _ => Value::Null,
        }
    }

    fn validate(&self) -> Result<(), String> {
        let cases = [
            self.text.is_some(),
            self.number.is_some(),
            self.flag.is_some(),
            self.null_value == Some(true),
        ];
        if cases.into_iter().filter(|present| *present).count() != 1
            || self.null_value == Some(false)
        {
            return Err("a literal takes exactly one value".into());
        }
        if let Some(number) = &self.number
            && number
                .as_i64()
                .is_none_or(|n| n.unsigned_abs() > (1 << 53) - 1)
        {
            return Err("a numeric literal must be a safe integer".into());
        }
        Ok(())
    }
}

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Rule {
    pub unrestricted: Option<bool>,
    pub kinds: Option<Vec<Kind>>,
    pub description: Option<String>,
    pub properties: Option<Vec<Definition>>,
    pub required: Option<Vec<String>>,
    pub additional: Option<bool>,
    pub items: Option<Box<Rule>>,
    pub min_items: Option<u32>,
    pub max_items: Option<u32>,
    pub unique_items: Option<bool>,
    pub min_length: Option<u32>,
    pub max_length: Option<u32>,
    pub minimum: Option<serde_json::Number>,
    pub maximum: Option<serde_json::Number>,
    pub pattern: Option<Pattern>,
    pub format: Option<Format>,
    pub literal: Option<Literal>,
    pub choices: Option<Vec<Literal>>,
    pub reference: Option<String>,
    pub all: Option<Vec<Rule>>,
    pub any: Option<Vec<Rule>>,
    pub one: Option<Vec<Rule>>,
    pub if_value: Option<Box<Rule>>,
    pub then_value: Option<Box<Rule>>,
    pub else_value: Option<Box<Rule>>,
    pub not: Option<Box<Rule>>,
}

#[derive(Deserialize, Serialize)]
pub struct Contract {
    pub result: String,
    pub document: Document,
    pub rule: Rule,
    pub definitions: BTreeMap<String, Rule>,
}

pub struct Profile(pub SemanticProfileId);

#[derive(Debug)]
pub struct Invalid(String);

impl std::fmt::Display for Invalid {
    fn fmt(&self, out: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        out.write_str(&self.0)
    }
}

impl std::error::Error for Invalid {}

impl SemanticProfile for Profile {
    type Model = Vec<Contract>;
    type Error = Invalid;

    fn identity(&self) -> &SemanticProfileId {
        &self.0
    }

    fn normalize(&self, ir: &WesleyIR) -> Result<Self::Model, Invalid> {
        normalize(ir).map_err(Invalid)
    }

    fn normalize_schema(
        &self,
        ir: &WesleyIR,
        schema_directives: &[SchemaDirectiveApplication],
    ) -> Result<Self::Model, Invalid> {
        if let Some(application) = schema_directives.first() {
            return Err(Invalid(format!(
                "schema: unsupported annotation @{}",
                application.name()
            )));
        }
        self.normalize(ir)
    }
}

fn annotation<T: DeserializeOwned>(
    directives: &indexmap::IndexMap<String, Value>,
    expected: &str,
) -> Result<T, String> {
    if let Some(other) = directives.keys().find(|name| name.as_str() != expected) {
        return Err(format!("unsupported annotation @{other}"));
    }
    let arguments = directives
        .get(expected)
        .ok_or_else(|| format!("missing @{expected}"))?;
    serde_json::from_value(arguments.clone()).map_err(|error| format!("@{expected}: {error}"))
}

fn normalize(ir: &WesleyIR) -> Result<Vec<Contract>, String> {
    const TYPES: &[&str] = &[
        "WireValue",
        "Document",
        "Definition",
        "Property",
        "Kind",
        "MatchMode",
        "Format",
        "Pattern",
        "Literal",
        "Rule",
    ];
    if let Some(directive) = ir
        .directive_definitions
        .iter()
        .find(|d| !matches!(d.name.as_str(), "contract" | "wire"))
    {
        return Err(format!("unsupported annotation @{}", directive.name));
    }
    let mut contracts = BTreeMap::new();
    for definition in &ir.types {
        let name = &definition.name;
        if TYPES.contains(&name.as_str()) {
            if !definition.directives.is_empty()
                || ir.enum_value_directives.contains_key(name)
                || definition
                    .fields
                    .iter()
                    .any(|field| !field.directives.is_empty())
            {
                return Err(format!(
                    "{name}: attributes on annotation types are unsupported"
                ));
            }
            continue;
        }
        if definition.kind != TypeKind::Object || !definition.implements.is_empty() {
            return Err(format!("{name}: expected a contract object"));
        }
        let contract: ContractAnnotation = annotation(&definition.directives, "contract")
            .map_err(|reason| format!("{name}: {reason}"))?;
        let result = contract
            .document
            .title
            .split_once(' ')
            .and_then(|(id, _)| id.strip_prefix("footprint."))
            .filter(|slug| {
                !slug.is_empty() && slug.bytes().all(|b| b.is_ascii_lowercase() || b == b'_')
            })
            .ok_or_else(|| format!("{name}: expected a versioned Footprint title"))?;
        let mut rule = contract.rule.unwrap_or_default();
        if rule.properties.is_some()
            || rule.required.is_some()
            || rule.kinds.as_deref() != Some(&[Kind::Object])
        {
            return Err(format!("{name}: declare root object fields with @wire"));
        }
        let mut properties = Vec::new();
        let mut required = Vec::new();
        for field in &definition.fields {
            if field.r#type.base != "WireValue"
                || !field.r#type.nullable
                || field.r#type.is_list
                || !field.arguments.is_empty()
            {
                return Err(format!("{name}.{}: expected a WireValue field", field.name));
            }
            let wire: WireAnnotation = annotation(&field.directives, "wire")
                .map_err(|reason| format!("{name}.{}: {reason}", field.name))?;
            if wire.required {
                required.push(field.name.clone());
            }
            properties.push(Definition {
                name: field.name.clone(),
                rule: wire.rule,
            });
        }
        rule.properties = Some(properties);
        rule.required = Some(required);
        let mut definitions = BTreeMap::new();
        for entry in contract.definitions {
            if definitions.insert(entry.name.clone(), entry.rule).is_some() {
                return Err(format!("{name}: duplicate definition {:?}", entry.name));
            }
        }
        validate(&rule, &definitions).map_err(|reason| format!("{name}: {reason}"))?;
        for (alias, rule) in &definitions {
            validate(rule, &definitions).map_err(|reason| format!("{name}.{alias}: {reason}"))?;
        }
        let result = result.to_owned();
        let model = Contract {
            result: result.clone(),
            document: contract.document,
            rule,
            definitions,
        };
        if contracts.insert(result.clone(), model).is_some() {
            return Err(format!("duplicate contract {result:?}"));
        }
    }
    if contracts.is_empty() {
        return Err("no wire contracts declared".into());
    }
    Ok(contracts.into_values().collect())
}

fn validate(rule: &Rule, definitions: &BTreeMap<String, Rule>) -> Result<(), String> {
    // These are alternative structural declarations. Predicates can be combined
    // explicitly with `all` so each target projects the same conjunction.
    let declared_shapes = [
        rule.kinds.is_some(),
        rule.reference.is_some(),
        rule.literal.is_some(),
        rule.choices.is_some(),
    ];
    if declared_shapes
        .into_iter()
        .filter(|declared| *declared)
        .count()
        > 1
    {
        return Err(
            "choose one of kinds, reference, literal or choices; use all for their conjunction"
                .into(),
        );
    }
    if let Some(names) = &rule.required {
        ensure_distinct(names.iter().map(String::as_str), "required property")?;
    }
    if let Some(kinds) = &rule.kinds
        && (kinds.is_empty() || kinds.iter().collect::<BTreeSet<_>>().len() != kinds.len())
    {
        return Err("kinds must name one or more distinct value kinds".into());
    }
    if let Some(reference) = &rule.reference
        && !definitions.contains_key(reference)
    {
        return Err(format!("unknown local reference {reference:?}"));
    }
    if let Some(pattern) = &rule.pattern {
        let status = Command::new("bun")
            .args(["-e", "new RegExp(process.argv[1], process.argv[2])", "--"])
            .arg(&pattern.source)
            .arg(pattern.flags())
            .output()
            .map_err(|error| format!("could not check the pattern with Bun: {error}"))?;
        if !status.status.success() {
            return Err(format!("invalid ECMAScript pattern {:?}", pattern.source));
        }
    }
    if let Some(literal) = &rule.literal {
        literal.validate()?;
    }
    if let Some(values) = &rule.choices {
        if values.is_empty() {
            return Err("choices cannot be empty".into());
        }
        for value in values {
            value.validate()?;
        }
        let encoded = values
            .iter()
            .map(|value| value.json().to_string())
            .collect::<Vec<_>>();
        ensure_distinct(encoded.iter().map(String::as_str), "choice")?;
    }
    if let Some(properties) = &rule.properties {
        ensure_distinct(
            properties.iter().map(|field| field.name.as_str()),
            "property",
        )?;
        for field in properties {
            validate(&field.rule, definitions)
                .map_err(|error| format!("{}: {error}", field.name))?;
        }
    }
    for group in [&rule.all, &rule.any, &rule.one].into_iter().flatten() {
        if group.is_empty() {
            return Err("compound rules cannot be empty".into());
        }
        for branch in group {
            validate(branch, definitions)?;
        }
    }
    for child in [
        &rule.items,
        &rule.if_value,
        &rule.then_value,
        &rule.else_value,
        &rule.not,
    ]
    .into_iter()
    .flatten()
    {
        validate(child, definitions)?;
    }
    if rule.if_value.is_some() != (rule.then_value.is_some() || rule.else_value.is_some()) {
        return Err("a conditional needs both a condition and a consequence".into());
    }
    if rule.unrestricted.is_some() {
        let encoded = serde_json::to_value(rule).map_err(|error| error.to_string())?;
        if rule.unrestricted != Some(true)
            || encoded
                .as_object()
                .is_none_or(|map| map.values().filter(|value| !value.is_null()).count() != 1)
        {
            return Err("unrestricted is a standalone rule".into());
        }
    }
    Ok(())
}

fn ensure_distinct<'a>(names: impl Iterator<Item = &'a str>, kind: &str) -> Result<(), String> {
    let mut seen = BTreeSet::new();
    for name in names {
        if !seen.insert(name) {
            return Err(format!("duplicate {kind} {name:?}"));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{PROFILE, Profile};
    use wesley_core::lower_schema_sdl_with_profile;
    use wesley_ir::SemanticProfileId;

    // Build on the actual profile declarations. The inputs deliberately change one fact.
    const SOURCE: &str = include_str!("../../../spec/footprint.graphql");

    fn rejects(input: &str, diagnostic: &str) -> Result<(), Box<dyn std::error::Error>> {
        let profile = Profile(SemanticProfileId::try_from(PROFILE.to_owned())?);
        let result = lower_schema_sdl_with_profile(input, &profile);
        let message = match result {
            Err(error) => error.to_string(),
            Ok(_) => return Err(format!("expected rejection containing {diagnostic:?}").into()),
        };
        assert!(message.contains(diagnostic), "{message}");
        Ok(())
    }

    #[test]
    fn rejects_an_unsupported_annotation() -> Result<(), Box<dyn std::error::Error>> {
        let source = format!(
            "directive @unsupported on OBJECT\n{}",
            SOURCE.replacen(
                "type Composition @contract",
                "type Composition @unsupported @contract",
                1,
            ),
        );
        rejects(&source, "unsupported annotation @unsupported")
    }

    #[test]
    fn rejects_an_unsupported_schema_application() -> Result<(), Box<dyn std::error::Error>> {
        for declaration in [
            "schema @wesley_ignored { query: Composition }",
            "extend schema @wesley_ignored",
        ] {
            let source = format!("{declaration}\n{SOURCE}");
            rejects(&source, "schema: unsupported annotation @wesley_ignored")?;
        }
        Ok(())
    }

    #[test]
    fn rejects_a_declared_unsupported_schema_application() -> Result<(), Box<dyn std::error::Error>>
    {
        for declaration in [
            "schema @unsupported { query: Composition }",
            "extend schema @unsupported",
        ] {
            let source = format!("directive @unsupported on SCHEMA\n{declaration}\n{SOURCE}");
            rejects(&source, "schema: unsupported annotation @unsupported")?;
        }
        Ok(())
    }

    #[test]
    fn rejects_an_unsupported_rule_member() -> Result<(), Box<dyn std::error::Error>> {
        let source = SOURCE.replacen(
            "rule: {kinds: [OBJECT]}",
            "rule: {kinds: [OBJECT], unsupported: true}",
            1,
        );
        rejects(&source, "undeclared input field 'unsupported'")
    }

    #[test]
    fn rejects_ambiguous_structural_siblings() -> Result<(), Box<dyn std::error::Error>> {
        let source = SOURCE.replacen(
            "{reference: \"lineRange\"}",
            "{reference: \"lineRange\", literal: {text: \"ready\"}}",
            1,
        );
        assert_ne!(source, SOURCE);
        rejects(
            &source,
            "choose one of kinds, reference, literal or choices",
        )
    }

    #[test]
    fn rejects_an_invalid_ecmascript_pattern() -> Result<(), Box<dyn std::error::Error>> {
        let source = SOURCE.replacen("^(?:[0-9a-f]{40}|[0-9a-f]{64})$", "[", 1);
        rejects(&source, "invalid ECMAScript pattern")
    }
}
