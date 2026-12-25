use std::ffi::OsString;
use std::path::PathBuf;

/// The side of the page whose size in pixels is given.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Side {
  Height,
  Width,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Request {
  pub(crate) source: PathBuf,
  /// Counted from 1.
  pub(crate) page: usize,
  pub(crate) side: Side,
  pub(crate) length: u32,
  pub(crate) dpi: u32,
  pub(crate) models: PathBuf,
  pub(crate) language: String,
  pub(crate) output: PathBuf,
}

#[derive(Debug, thiserror::Error)]
pub(crate) enum Error {
  #[error(
    "expected --source, --page, --width or --height, --dpi, --models, --language and --output"
  )]
  Usage,
  #[error("the PDF could not be read: {0}")]
  Source(std::io::Error),
  #[error("the page could not be drawn: {0}")]
  Page(#[from] reader_core::Error),
  #[error("the page could not be drawn completely")]
  IncompletePage,
  #[error("the PDF is damaged, so parts of the page may be missing")]
  Damaged,
  #[error("the text could not be read: {0}")]
  Text(#[from] reader_ocr::OcrError),
  #[error("the page image could not be written: {0}")]
  Output(std::io::Error),
}

impl Request {
  /// Every argument has the form `--name=value` and is given exactly once.
  pub(crate) fn from_args(
    args: impl Iterator<Item = OsString>,
  ) -> Result<Self, Error> {
    let mut source = None;
    let mut page = None;
    let mut size = None;
    let mut dpi = None;
    let mut models = None;
    let mut language = None;
    let mut output = None;
    for arg in args {
      let arg = arg.into_string().map_err(|_| Error::Usage)?;
      let (name, value) = arg.split_once('=').ok_or(Error::Usage)?;
      let is_repeated = match name {
        "--source" => source.replace(PathBuf::from(value)).is_some(),
        "--page" => page.replace(positive(value)?).is_some(),
        "--width" => size.replace((Side::Width, positive(value)?)).is_some(),
        "--height" => size.replace((Side::Height, positive(value)?)).is_some(),
        "--dpi" => dpi.replace(positive(value)?).is_some(),
        "--models" => models.replace(PathBuf::from(value)).is_some(),
        "--language" => language.replace(value.to_owned()).is_some(),
        "--output" => output.replace(PathBuf::from(value)).is_some(),
        _ => true,
      };
      if is_repeated {
        return Err(Error::Usage);
      }
    }
    let (measured, length) = size.ok_or(Error::Usage)?;
    Ok(Self {
      source: source.ok_or(Error::Usage)?,
      page: usize::try_from(page.ok_or(Error::Usage)?)
        .map_err(|_| Error::Usage)?,
      side: measured,
      length,
      dpi: dpi.ok_or(Error::Usage)?,
      models: models.ok_or(Error::Usage)?,
      language: language.ok_or(Error::Usage)?,
      output: output.ok_or(Error::Usage)?,
    })
  }
}

fn positive(value: &str) -> Result<u32, Error> {
  match value.parse() {
    Ok(0) | Err(_) => Err(Error::Usage),
    Ok(number) => Ok(number),
  }
}

#[cfg(test)]
mod tests {
  use std::ffi::OsString;

  use super::{Error, Request, Side};

  const ARGS: [&str; 7] = [
    "--source=a=b.pdf",
    "--page=2",
    "--width=2481",
    "--dpi=300",
    "--models=models",
    "--language=cs",
    "--output=page.rgb",
  ];

  fn parse(args: &[&str]) -> Result<Request, Error> {
    Request::from_args(args.iter().map(OsString::from))
  }

  #[test]
  fn reads_every_argument() {
    let request = parse(&ARGS).ok();
    assert_eq!(
      request,
      Some(Request {
        source: "a=b.pdf".into(),
        page: 2,
        side: Side::Width,
        length: 2481,
        dpi: 300,
        models: "models".into(),
        language: "cs".to_owned(),
        output: "page.rgb".into(),
      })
    );
  }

  #[test]
  fn refuses_missing_repeated_and_unknown_arguments() {
    for left_out in ARGS {
      let rest: Vec<&str> =
        ARGS.into_iter().filter(|arg| *arg != left_out).collect();
      assert!(parse(&rest).is_err(), "without {left_out}");
      let mut twice = ARGS.to_vec();
      twice.push(left_out);
      assert!(parse(&twice).is_err(), "twice {left_out}");
    }
    for extra in ["--height=10", "--engine=vision", "page.pdf"] {
      let mut more = ARGS.to_vec();
      more.push(extra);
      assert!(parse(&more).is_err(), "with {extra}");
    }
  }

  #[cfg(unix)]
  #[test]
  fn refuses_an_argument_that_is_not_utf_8() {
    use std::os::unix::ffi::OsStringExt as _;

    let args = ARGS
      .iter()
      .skip(1)
      .map(OsString::from)
      .chain([OsString::from_vec(b"--source=\xff.pdf".to_vec())]);
    assert!(matches!(Request::from_args(args), Err(Error::Usage)));
  }

  #[test]
  fn refuses_sizes_that_are_not_positive_whole_numbers() {
    for value in [
      "--page=0",
      "--page=-1",
      "--page=1.5",
      "--page=",
      "--page=4294967296",
    ] {
      let mut args = ARGS;
      args[1] = value;
      assert!(parse(&args).is_err(), "{value}");
    }
  }
}
