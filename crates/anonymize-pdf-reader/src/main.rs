//! Draws one page of a PDF and reads the text in exactly those pixels.
//!
//! It runs as a child process for one page, so that a crash, a hang or a
//! memory limit ends only that process. It ends with exit code 0 only after the
//! pixels and the report are complete. The report goes to standard output, the
//! pixels (RGB, 8 bits, rows from the top) to a new file.

#![expect(
  clippy::redundant_pub_crate,
  reason = "rustc's unreachable_pub asks for the opposite in a program"
)]

mod page;
mod request;

use std::alloc::System;
use std::io::Write as _;
use std::process::ExitCode;

use cap::Cap;

/// A dense A4 page at 300 DPI needs less than 1 GiB.
const MEMORY_LIMIT_BYTES: usize = 4 * 1024 * 1024 * 1024;

/// Ends the process when it is reached, on every system.
#[global_allocator]
static ALLOCATOR: Cap<System> = Cap::new(System, MEMORY_LIMIT_BYTES);

/// darkline continues after some panics and would leave out what it was drawing.
/// Stops it uses on purpose do not call this hook.
fn abort_on_panic() {
  std::panic::set_hook(Box::new(|_| std::process::abort()));
}

fn main() -> ExitCode {
  abort_on_panic();
  let report = request::Request::from_args(std::env::args_os().skip(1))
    .and_then(|request| page::read(&request));
  match report {
    Ok(report) => {
      let mut output = std::io::stdout().lock();
      if writeln!(output, "{report}")
        .and_then(|()| output.flush())
        .is_ok()
      {
        ExitCode::SUCCESS
      } else {
        ExitCode::FAILURE
      }
    }
    Err(error) => {
      // Nothing else can be done when standard error is closed.
      let _closed = writeln!(std::io::stderr(), "{error}");
      ExitCode::FAILURE
    }
  }
}
