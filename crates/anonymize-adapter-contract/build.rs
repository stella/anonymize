//! Build-time compression of the static regex table.
//!
//! The table's rows repeat long lists of towns and word endings, which every
//! binary would otherwise carry in full.

use std::env;
use std::error::Error;
use std::fs;
use std::path::Path;

const TABLE_PATH: &str = "src/assemble/native-regex-table.json";

// Cargo reads its directives from the build script's standard output.
#[allow(clippy::print_stdout, clippy::disallowed_macros)]
fn main() -> Result<(), Box<dyn Error>> {
  println!("cargo:rerun-if-changed={TABLE_PATH}");
  let table = Path::new(&env::var("CARGO_MANIFEST_DIR")?).join(TABLE_PATH);
  let compressed =
    lz4_flex::block::compress_prepend_size(&fs::read(&table).map_err(
      |error| format!("failed to read {}: {error}", table.display()),
    )?);
  let out_path =
    Path::new(&env::var("OUT_DIR")?).join("native-regex-table.json.lz4");
  fs::write(out_path, compressed)?;
  Ok(())
}
