#![forbid(unsafe_code)]

mod json_schema;
mod profile;
mod shape;
mod typescript;

use std::{env, error::Error, fs, path::Path};

use wesley_core::lower_schema_sdl_with_profile;
use wesley_ir::SemanticProfileId;

fn main() -> Result<(), Box<dyn Error>> {
    let args = env::args().skip(1).collect::<Vec<_>>();
    let [input, destination] = args.as_slice() else {
        return Err("usage: footprint-wire-contracts <SDL> <output directory>".into());
    };
    let profile = profile::Profile(SemanticProfileId::try_from(profile::PROFILE.to_owned())?);
    let normalized = lower_schema_sdl_with_profile(&fs::read_to_string(input)?, &profile)?;
    let output = Path::new(destination);
    let mut artifacts = Vec::new();
    for contract in normalized.model_for(&profile.0)? {
        let memory = bumpalo::Bump::new();
        let shapes = shape::lower(contract, &memory)?;
        let prefix = format!("footprint.{}", contract.result);
        let types = typescript::render(&shapes).map_err(|error| format!("{prefix}: {error}"))?;
        let zod = wesley_zod::emit_contract_document_zod_with_types(
            "Wire",
            &shapes.root,
            &shapes.definitions,
            Some("./formats"),
            &format!("./{prefix}.generated.types"),
        )?;
        artifacts.extend([
            (
                format!("{prefix}.schema.json"),
                json_schema::render(contract),
            ),
            (format!("{prefix}.generated.types.ts"), types),
            (format!("{prefix}.generated.zod.ts"), zod),
        ]);
    }
    fs::create_dir_all(output)?;
    for (file, contents) in artifacts {
        fs::write(output.join(file), contents)?;
    }
    Ok(())
}
