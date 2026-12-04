use wesley_typescript_syntax::{Declaration, Module, Property, StringIndex, TsType};
use wesley_zod::{
    ContractLiteral, ContractPredicate, ContractSchema as Shape, FieldPresence, ObjectClosure,
};

use crate::shape::Shapes;

pub fn render(shapes: &Shapes<'_>) -> Result<String, String> {
    let mut declarations = Vec::new();
    for (name, shape) in shapes
        .definitions
        .iter()
        .map(|item| (item.name, &item.schema))
        .chain([("Wire", &shapes.root)])
    {
        declarations.push(Declaration::TypeAlias {
            name: name.to_owned(),
            doc: None,
            ty: ty(shape)?,
        });
    }
    wesley_typescript_syntax::print_module(&Module {
        doc: Some("Generated from spec/footprint.graphql.".to_owned()),
        declarations,
    })
    .map_err(|error| error.to_string())
}

fn ty(shape: &Shape<'_>) -> Result<TsType, String> {
    Ok(match shape {
        Shape::Unknown => TsType::Unknown,
        Shape::String | Shape::StringMatching(_) | Shape::Text { .. } | Shape::Formatted(_) => {
            TsType::String
        }
        Shape::Number { .. } => TsType::Number,
        Shape::Boolean => TsType::Boolean,
        Shape::Literal(value) => match value {
            ContractLiteral::String(text) => TsType::StringLiteral((*text).to_owned()),
            ContractLiteral::Number(value) => TsType::NumberLiteral(*value as i64),
            ContractLiteral::Boolean(value) => TsType::BooleanLiteral(*value),
        },
        Shape::Enum(values) => TsType::Union(
            values
                .iter()
                .map(|value| TsType::StringLiteral((*value).to_owned()))
                .collect(),
        ),
        Shape::Array { element, .. } | Shape::UniqueArray { element, .. } => {
            TsType::Array(Box::new(ty(element)?))
        }
        Shape::AnyOf(values) | Shape::OneOf(values) => {
            TsType::Union(values.iter().map(ty).collect::<Result<_, _>>()?)
        }
        Shape::AllOf(_) => return Err("intersection types are outside the wire profile".into()),
        Shape::Object { fields, closure } => {
            let mut properties = Vec::new();
            for field in *fields {
                let ty = if field.nullable {
                    nullable(&field.schema)?
                } else {
                    ty(&field.schema)?
                };
                properties.push(Property {
                    name: field.name.to_owned(),
                    doc: None,
                    optional: field.presence == FieldPresence::Optional,
                    readonly: false,
                    ty,
                });
            }
            match closure {
                ObjectClosure::Closed => TsType::Object(properties),
                ObjectClosure::Open => TsType::ObjectWithStringIndex {
                    index: StringIndex {
                        parameter: "key".into(),
                        readonly: false,
                        ty: Box::new(TsType::Unknown),
                    },
                    properties,
                },
            }
        }
        Shape::Reference(name) => TsType::Ref((*name).to_owned()),
        Shape::Nullable(inner) => nullable(inner)?,
        Shape::Constrained { shape, .. } => ty(shape)?,
    })
}

fn nullable(shape: &Shape<'_>) -> Result<TsType, String> {
    if excludes_every_non_null_value(shape) {
        return Err(
            "an exact-null output needs an explicit Zod null shape; use null-only rules in predicates"
                .into(),
        );
    }
    Ok(TsType::Union(vec![ty(shape)?, TsType::Null]))
}

fn excludes_every_non_null_value(shape: &Shape<'_>) -> bool {
    match shape {
        // The validation projection encodes an impossible non-null value as string AND NOT string.
        Shape::Constrained {
            shape: Shape::String,
            predicate:
                ContractPredicate::All(
                    [ContractPredicate::Not(ContractPredicate::Schema(Shape::String))],
                ),
        } => true,
        Shape::Constrained { shape, .. } | Shape::Nullable(shape) => {
            excludes_every_non_null_value(shape)
        }
        Shape::AnyOf(shapes) | Shape::OneOf(shapes) => {
            shapes.iter().all(excludes_every_non_null_value)
        }
        Shape::AllOf(shapes) => shapes.iter().any(excludes_every_non_null_value),
        _ => false,
    }
}
