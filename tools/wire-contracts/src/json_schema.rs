use serde_json::{Map, Value, json};

use crate::profile::{Contract, Format, Kind, Rule};

impl Kind {
    fn json_name(self) -> &'static str {
        match self {
            Self::String => "string",
            Self::Integer => "integer",
            Self::Number => "number",
            Self::Boolean => "boolean",
            Self::Null => "null",
            Self::Array => "array",
            Self::Object => "object",
        }
    }
}

impl Format {
    fn json_name(self) -> &'static str {
        match self {
            Self::Uri => "uri",
            Self::DateTime => "date-time",
        }
    }
}

pub fn render(model: &Contract) -> String {
    let mut document = rule_map(&model.rule);
    document.insert(
        "$schema".into(),
        json!("https://json-schema.org/draft/2020-12/schema"),
    );
    document.insert("$id".into(), json!(model.document.id));
    document.insert("title".into(), json!(model.document.title));
    if let Some(description) = &model.document.description {
        document.insert("description".into(), json!(description));
    }
    if !model.definitions.is_empty() {
        let definitions = model
            .definitions
            .iter()
            .map(|(name, rule)| (name.clone(), node(rule)))
            .collect();
        document.insert("$defs".into(), Value::Object(definitions));
    }
    wesley_json_schema::to_document_string(&Value::Object(document))
}

fn node(rule: &Rule) -> Value {
    if rule.unrestricted == Some(true) {
        Value::Bool(true)
    } else {
        Value::Object(rule_map(rule))
    }
}

fn rule_map(rule: &Rule) -> Map<String, Value> {
    let mut object = Map::new();
    let mut insert = |name: &str, value: Option<Value>| {
        if let Some(value) = value {
            object.insert(name.into(), value);
        }
    };
    insert(
        "type",
        rule.kinds.as_deref().map(|kinds| match kinds {
            [kind] => json!(kind.json_name()),
            many => json!(many.iter().map(|kind| kind.json_name()).collect::<Vec<_>>()),
        }),
    );
    insert("description", rule.description.as_ref().map(|v| json!(v)));
    insert(
        "properties",
        rule.properties.as_ref().map(|properties| {
            Value::Object(
                properties
                    .iter()
                    .map(|property| (property.name.clone(), node(&property.rule)))
                    .collect(),
            )
        }),
    );
    insert("required", rule.required.as_ref().map(|v| json!(v)));
    insert("additionalProperties", rule.additional.map(Value::Bool));
    insert("items", rule.items.as_deref().map(node));
    insert("minItems", rule.min_items.map(|v| json!(v)));
    insert("maxItems", rule.max_items.map(|v| json!(v)));
    insert("uniqueItems", rule.unique_items.map(Value::Bool));
    insert("minLength", rule.min_length.map(|v| json!(v)));
    insert("maxLength", rule.max_length.map(|v| json!(v)));
    insert("minimum", rule.minimum.clone().map(Value::Number));
    insert("maximum", rule.maximum.clone().map(Value::Number));
    insert("pattern", rule.pattern.as_ref().map(|v| json!(v.source)));
    insert("format", rule.format.map(|v| json!(v.json_name())));
    insert("const", rule.literal.as_ref().map(|v| v.json()));
    insert(
        "enum",
        rule.choices
            .as_ref()
            .map(|values| Value::Array(values.iter().map(|v| v.json()).collect())),
    );
    insert(
        "$ref",
        rule.reference
            .as_ref()
            .map(|v| json!(format!("#/$defs/{v}"))),
    );
    for (key, group) in [
        ("allOf", &rule.all),
        ("anyOf", &rule.any),
        ("oneOf", &rule.one),
    ] {
        insert(
            key,
            group
                .as_ref()
                .map(|rules| Value::Array(rules.iter().map(node).collect())),
        );
    }
    for (key, subrule) in [
        ("if", &rule.if_value),
        ("then", &rule.then_value),
        ("else", &rule.else_value),
        ("not", &rule.not),
    ] {
        insert(key, subrule.as_deref().map(node));
    }
    object
}
