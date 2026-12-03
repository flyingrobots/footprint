use std::collections::{BTreeMap, BTreeSet};

use bumpalo::Bump;
use serde_json::Value;
use wesley_zod::{
    ContractDefinition, ContractField, ContractFormat, ContractLiteral, ContractPredicate as Test,
    ContractSchema as Shape, FieldPresence, LengthBounds, NumberBounds, NumberKind, ObjectClosure,
    Pattern, ValidatedPattern,
};

use crate::profile::{Contract, Format, Kind, Literal, Rule};

type Result<T> = std::result::Result<T, String>;

pub struct Shapes<'a> {
    pub root: Shape<'a>,
    pub definitions: Vec<ContractDefinition<'a>>,
}

pub fn lower<'a>(model: &'a Contract, memory: &'a Bump) -> Result<Shapes<'a>> {
    let projection = Projection {
        memory,
        definitions: &model.definitions,
        nullable: model
            .definitions
            .iter()
            .map(|(name, rule)| {
                (
                    name.as_str(),
                    admits_null(rule, &model.definitions, &mut BTreeSet::new()),
                )
            })
            .collect(),
    };
    let mut definitions = Vec::new();
    for (name, rule) in &model.definitions {
        definitions.push(ContractDefinition {
            name: projection.binding(name),
            schema: projection.schema(rule, true)?,
        });
        if projection.nullable[name.as_str()] {
            definitions.push(ContractDefinition {
                name: projection.non_null_name(name),
                schema: projection.schema(rule, false)?,
            });
        }
    }
    Ok(Shapes {
        root: projection.schema(&model.rule, true)?,
        definitions,
    })
}

struct Projection<'a> {
    memory: &'a Bump,
    definitions: &'a BTreeMap<String, Rule>,
    nullable: BTreeMap<&'a str, bool>,
}

impl<'a> Projection<'a> {
    fn schema(&self, rule: &'a Rule, allow_null: bool) -> Result<Shape<'a>> {
        let explicit = rule.kinds.is_some()
            || rule.reference.is_some()
            || rule.literal.is_some()
            || rule.choices.is_some();
        let group_as_shape = !explicit && rule.one.is_some() != rule.any.is_some();
        let (shape, mut tests) = if let Some(kinds) = &rule.kinds {
            let shapes = kinds
                .iter()
                .filter(|kind| **kind != Kind::Null)
                .map(|kind| self.kind(*kind, rule))
                .collect::<Result<Vec<_>>>()?;
            let shape = self.union(&shapes, false, allow_null && kinds.contains(&Kind::Null));
            (shape, Vec::new())
        } else if let Some(reference) = &rule.reference {
            let reference = if !allow_null && self.nullable[reference.as_str()] {
                self.non_null_name(reference)
            } else {
                self.binding(reference)
            };
            (Shape::Reference(reference), self.partial(rule)?)
        } else if let Some(literal) = &rule.literal {
            let shape = self.union(
                &self.literal(literal)?,
                false,
                allow_null && literal.null_value == Some(true),
            );
            (shape, self.partial(rule)?)
        } else if let Some(literals) = &rule.choices {
            let non_null = literals
                .iter()
                .map(|item| self.literal(item))
                .collect::<Result<Vec<_>>>()?
                .into_iter()
                .flatten()
                .collect::<Vec<_>>();
            let nullable = allow_null && literals.iter().any(|item| item.null_value == Some(true));
            (self.union(&non_null, false, nullable), self.partial(rule)?)
        } else if group_as_shape {
            let (group, exclusive) = match (&rule.one, &rule.any) {
                (Some(rules), None) => (rules, true),
                (None, Some(rules)) => (rules, false),
                _ => unreachable!(),
            };
            let with_null = allow_null && admits_null(rule, self.definitions, &mut BTreeSet::new());
            let shapes = group
                .iter()
                .filter(|branch| !only_null(branch))
                .map(|branch| self.schema(branch, false))
                .collect::<Result<Vec<_>>>()?;
            (
                self.union(&shapes, exclusive, with_null),
                self.partial(rule)?,
            )
        } else {
            (Shape::Unknown, self.partial(rule)?)
        };

        if rule.kinds.is_some() {
            if let Some(reference) = &rule.reference {
                tests.push(self.test_schema(Shape::Reference(self.binding(reference))));
            }
            if let Some(value) = &rule.literal {
                tests.push(self.test_schema(self.union(
                    &self.literal(value)?,
                    false,
                    value.null_value == Some(true),
                )));
            }
            if let Some(values) = &rule.choices {
                let choices = values
                    .iter()
                    .map(|value| self.literal(value))
                    .collect::<Result<Vec<_>>>()?
                    .into_iter()
                    .flatten()
                    .collect::<Vec<_>>();
                tests.push(self.test_schema(self.union(
                    &choices,
                    false,
                    values.iter().any(|value| value.null_value == Some(true)),
                )));
            }
        }
        if let Some(group) = &rule.all {
            tests.push(Test::All(self.group_test(group)?));
        }
        if !group_as_shape {
            if let Some(group) = &rule.any {
                tests.push(Test::Any(self.group_test(group)?));
            }
            if let Some(group) = &rule.one {
                tests.push(Test::One(self.group_test(group)?));
            }
        }
        if let Some(condition) = &rule.if_value {
            let condition = self
                .memory
                .alloc(self.test_schema(self.schema(condition, true)?));
            let consequence = self
                .optional_test(rule.then_value.as_deref())?
                .unwrap_or_else(|| self.memory.alloc(Test::All(&[])));
            tests.push(Test::If {
                condition,
                then: consequence,
                otherwise: self.optional_test(rule.else_value.as_deref())?,
            });
        }
        if let Some(negated) = self.optional_test(rule.not.as_deref())? {
            tests.push(Test::Not(negated));
        }
        if rule
            .kinds
            .as_ref()
            .is_some_and(|kinds| kinds.contains(&Kind::String))
            && let Some(format) = rule.format
        {
            tests.push(self.conditional(
                Shape::String,
                self.test_schema(Shape::Formatted(format.into())),
            ));
        }
        if !allow_null && matches!(shape, Shape::Unknown) && !tests.is_empty() {
            let null = self
                .memory
                .alloc(self.test_schema(self.union(&[], false, true)));
            tests.push(Test::Not(null));
        }
        Ok(self.constrain(shape, &tests))
    }

    fn kind(&self, kind: Kind, rule: &'a Rule) -> Result<Shape<'a>> {
        Ok(match kind {
            Kind::String => self.text(rule)?,
            Kind::Integer => self.number(rule, NumberKind::Integer),
            Kind::Number => self.number(rule, NumberKind::Number),
            Kind::Boolean => Shape::Boolean,
            Kind::Array => self.array(rule)?,
            Kind::Object => self.object(rule)?,
            Kind::Null => self.union(&[], false, true),
        })
    }

    fn object(&self, rule: &'a Rule) -> Result<Shape<'a>> {
        let required = rule.required.as_deref().unwrap_or_default();
        let mut fields = Vec::new();
        for field in rule.properties.as_deref().unwrap_or_default() {
            fields.push(ContractField {
                name: &field.name,
                schema: self.schema(&field.rule, false)?,
                presence: if required.contains(&field.name) {
                    FieldPresence::Required
                } else {
                    FieldPresence::Optional
                },
                nullable: admits_null(&field.rule, self.definitions, &mut BTreeSet::new()),
            });
        }
        for name in required {
            if !fields.iter().any(|field| field.name == name) {
                if rule.additional == Some(false) {
                    return Err(format!(
                        "closed object requires an undeclared field {name:?}"
                    ));
                }
                fields.push(ContractField {
                    name,
                    schema: Shape::Unknown,
                    presence: FieldPresence::Required,
                    nullable: true,
                });
            }
        }
        Ok(Shape::Object {
            fields: self.memory.alloc_slice_copy(&fields),
            closure: if rule.additional == Some(false) {
                ObjectClosure::Closed
            } else {
                ObjectClosure::Open
            },
        })
    }

    fn partial(&self, rule: &'a Rule) -> Result<Vec<Test<'a>>> {
        let mut tests = Vec::new();
        if rule.properties.is_some() || rule.required.is_some() || rule.additional.is_some() {
            // These keywords are conditional on an object, even if a matching branch has no declared kind.
            tests.push(self.conditional(
                Shape::Object {
                    fields: &[],
                    closure: ObjectClosure::Open,
                },
                self.test_schema(self.object(rule)?),
            ));
        }
        if rule.minimum.is_some() || rule.maximum.is_some() {
            let finite = Shape::Number {
                kind: NumberKind::Number,
                bounds: NumberBounds::default(),
            };
            tests.push(self.conditional(
                finite,
                self.test_schema(self.number(rule, NumberKind::Number)),
            ));
        }
        if rule.min_length.is_some() || rule.max_length.is_some() || rule.pattern.is_some() {
            tests.push(self.conditional(Shape::String, self.test_schema(self.text(rule)?)));
        }
        if let Some(format) = rule.format {
            tests.push(self.conditional(
                Shape::String,
                self.test_schema(Shape::Formatted(format.into())),
            ));
        }
        if rule.items.is_some()
            || rule.min_items.is_some()
            || rule.max_items.is_some()
            || rule.unique_items.is_some()
        {
            let array = Shape::Array {
                element: &Shape::Unknown,
                bounds: LengthBounds::default(),
            };
            tests.push(self.conditional(array, self.test_schema(self.array(rule)?)));
        }
        Ok(tests)
    }

    fn group_test(&self, rules: &'a [Rule]) -> Result<&'a [Test<'a>]> {
        let members = rules
            .iter()
            .map(|rule| {
                self.schema(rule, true)
                    .map(|schema| self.test_schema(schema))
            })
            .collect::<Result<Vec<_>>>()?;
        Ok(self.memory.alloc_slice_copy(&members))
    }

    fn optional_test(&self, rule: Option<&'a Rule>) -> Result<Option<&'a Test<'a>>> {
        rule.map(|rule| {
            self.schema(rule, true)
                .map(|schema| &*self.memory.alloc(self.test_schema(schema)))
        })
        .transpose()
    }

    fn conditional(&self, domain: Shape<'a>, consequence: Test<'a>) -> Test<'a> {
        Test::If {
            condition: self.memory.alloc(self.test_schema(domain)),
            then: self.memory.alloc(consequence),
            otherwise: None,
        }
    }

    fn test_schema(&self, schema: Shape<'a>) -> Test<'a> {
        Test::Schema(self.memory.alloc(schema))
    }

    fn constrain(&self, shape: Shape<'a>, tests: &[Test<'a>]) -> Shape<'a> {
        if tests.is_empty() {
            return shape;
        }
        Shape::Constrained {
            shape: self.memory.alloc(shape),
            predicate: self
                .memory
                .alloc(Test::All(self.memory.alloc_slice_copy(tests))),
        }
    }

    fn union(&self, shapes: &[Shape<'a>], exclusive: bool, nullable: bool) -> Shape<'a> {
        let shape = match shapes {
            [] => {
                // No non-null value is admissible. The constrained bottom is only used
                // inside value tests or before the field's explicit nullability wrapper.
                let test = self.memory.alloc(self.test_schema(Shape::String));
                self.constrain(Shape::String, &[Test::Not(test)])
            }
            [shape] => *shape,
            several if exclusive => Shape::OneOf(self.memory.alloc_slice_copy(several)),
            several => Shape::AnyOf(self.memory.alloc_slice_copy(several)),
        };
        if nullable {
            Shape::Nullable(self.memory.alloc(shape))
        } else {
            shape
        }
    }

    fn binding(&self, name: &str) -> &'a str {
        self.memory.alloc_str(&format!("Shape_{name}"))
    }

    fn non_null_name(&self, name: &str) -> &'a str {
        self.memory.alloc_str(&format!("NonNull_{name}"))
    }

    fn text(&self, rule: &'a Rule) -> Result<Shape<'a>> {
        let pattern = rule
            .pattern
            .as_ref()
            .map(|pattern| {
                // The profile validated these constructor arguments in Bun before emitting any target.
                ValidatedPattern::new(
                    Pattern {
                        source: &pattern.source,
                        flags: pattern.flags(),
                    },
                    |_| Ok(()),
                )
            })
            .transpose()
            .map_err(|error| error.to_string())?;
        Ok(Shape::Text {
            pattern,
            bounds: LengthBounds {
                minimum: rule.min_length,
                maximum: rule.max_length,
            },
        })
    }

    fn number(&self, rule: &Rule, kind: NumberKind) -> Shape<'a> {
        Shape::Number {
            kind,
            bounds: NumberBounds {
                minimum: rule.minimum.as_ref().and_then(serde_json::Number::as_f64),
                maximum: rule.maximum.as_ref().and_then(serde_json::Number::as_f64),
            },
        }
    }

    fn array(&self, rule: &'a Rule) -> Result<Shape<'a>> {
        let element = match &rule.items {
            Some(item) => self.schema(item, true)?,
            None => Shape::Unknown,
        };
        let element = self.memory.alloc(element);
        let bounds = LengthBounds {
            minimum: rule.min_items,
            maximum: rule.max_items,
        };
        Ok(if rule.unique_items == Some(true) {
            Shape::UniqueArray { element, bounds }
        } else {
            Shape::Array { element, bounds }
        })
    }

    fn literal(&self, literal: &'a Literal) -> Result<Vec<Shape<'a>>> {
        if let Some(text) = &literal.text {
            Ok(vec![Shape::Literal(ContractLiteral::String(text))])
        } else if let Some(value) = literal.flag {
            Ok(vec![Shape::Literal(ContractLiteral::Boolean(value))])
        } else if let Some(value) = literal.number.as_ref().and_then(serde_json::Number::as_f64) {
            Ok(vec![Shape::Literal(ContractLiteral::Number(value))])
        } else if literal.null_value == Some(true) {
            Ok(Vec::new())
        } else {
            Err("unvalidated literal".into())
        }
    }
}

fn only_null(rule: &Rule) -> bool {
    rule.kinds.as_deref() == Some(&[Kind::Null])
        || rule
            .literal
            .as_ref()
            .is_some_and(|value| value.null_value == Some(true))
}

fn admits_null<'a>(
    rule: &'a Rule,
    definitions: &'a BTreeMap<String, Rule>,
    visiting: &mut BTreeSet<&'a str>,
) -> bool {
    if rule
        .kinds
        .as_ref()
        .is_some_and(|values| !values.contains(&Kind::Null))
        || rule
            .literal
            .as_ref()
            .is_some_and(|value| value.json() != Value::Null)
        || rule
            .choices
            .as_ref()
            .is_some_and(|values| values.iter().all(|value| value.json() != Value::Null))
    {
        return false;
    }
    if let Some(name) = &rule.reference {
        if !visiting.insert(name) {
            return false;
        }
        let accepts = admits_null(&definitions[name], definitions, visiting);
        visiting.remove(name.as_str());
        if !accepts {
            return false;
        }
    }
    if rule.all.as_ref().is_some_and(|rules| {
        rules
            .iter()
            .any(|branch| !admits_null(branch, definitions, visiting))
    }) || rule.any.as_ref().is_some_and(|rules| {
        !rules
            .iter()
            .any(|branch| admits_null(branch, definitions, visiting))
    }) || rule.one.as_ref().is_some_and(|rules| {
        rules
            .iter()
            .filter(|branch| admits_null(branch, definitions, visiting))
            .count()
            != 1
    }) || rule
        .not
        .as_ref()
        .is_some_and(|branch| admits_null(branch, definitions, visiting))
    {
        return false;
    }
    let branch = if rule
        .if_value
        .as_ref()
        .is_some_and(|condition| admits_null(condition, definitions, visiting))
    {
        &rule.then_value
    } else {
        &rule.else_value
    };
    branch
        .as_ref()
        .is_none_or(|resolution| admits_null(resolution, definitions, visiting))
}

impl From<Format> for ContractFormat {
    fn from(format: Format) -> Self {
        match format {
            Format::Uri => Self::Uri,
            Format::DateTime => Self::DateTime,
        }
    }
}
