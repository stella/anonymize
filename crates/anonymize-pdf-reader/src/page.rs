use std::fs::File;
use std::io::Write as _;

use reader_core::{Bitmap, CancelToken, Document, RenderRequest};
use reader_ocr::paddle::PaddleEngine;
use reader_ocr::{
  Affine, ImageRef, Ocr, OcrOptions, OcrRequest, Quad, TextLayer,
};
use serde_json::{Value, json};

use crate::request::{Error, Request, Side};

const SCHEMA: &str = "stella.pdf-reader/1";
/// The release whose commit `Cargo.toml` names. It decides how a page is drawn
/// and read. The workspace repeats darkline's patches, because Cargo applies
/// only those of the workspace that builds.
const DARKLINE_VERSION: &str = "1.5.16";
const POINTS_PER_INCH: f32 = 72.0;
const MAX_RENDER_THREADS: usize = 8;
const RGBA_BYTES: usize = 4;

/// Draws the page, writes its pixels and returns the report about its text.
pub(crate) fn read(request: &Request) -> Result<Value, Error> {
  let document = Document::from_bytes(
    std::fs::read(&request.source).map_err(Error::Source)?,
    None,
  )?;
  let image = draw(&document, request)?;
  let text = recognize(&image, request)?;
  write_pixels(&image, request).map_err(Error::Output)?;
  Ok(report(request.page, &image, &text))
}

fn draw(document: &Document, request: &Request) -> Result<Bitmap, Error> {
  let page = request.page.checked_sub(1).ok_or(Error::Usage)?;
  let points = document.page_size(page)?;
  let length = match request.side {
    Side::Height => points.h,
    Side::Width => points.w,
  };
  let threads = std::thread::available_parallelism()
    .map_or(1, |count| count.get().min(MAX_RENDER_THREADS));
  let image = document
    .render(
      &RenderRequest::page(page, as_f32(request.length) / length)
        .threads(u16::try_from(threads).unwrap_or(1)),
      &CancelToken::new(),
    )?
    .require_complete(page)?;
  // The library repairs what it can, but does not say what it had to leave out.
  // Drawing reads more of the file, so this is asked afterwards.
  if !document.repairs().is_empty() {
    return Err(Error::Damaged);
  }
  let is_opaque = image
    .data
    .as_chunks::<RGBA_BYTES>()
    .0
    .iter()
    .all(|[_, _, _, alpha]| *alpha == u8::MAX);
  if is_opaque {
    Ok(image)
  } else {
    Err(Error::IncompletePage)
  }
}

fn recognize(image: &Bitmap, request: &Request) -> Result<TextLayer, Error> {
  let row_bytes = usize::try_from(image.width)
    .ok()
    .and_then(|width| width.checked_mul(RGBA_BYTES))
    .ok_or(Error::IncompletePage)?;
  let scale = POINTS_PER_INCH / as_f32(request.dpi);
  let to_points = Affine {
    a: scale,
    b: 0.0,
    c: 0.0,
    d: scale,
    e: 0.0,
    f: 0.0,
  };
  let options = OcrOptions {
    languages: vec![request.language.clone()],
    ..OcrOptions::default()
  };
  let pixels =
    ImageRef::new(&image.data, image.width, image.height, row_bytes)?;
  Ok(
    Ocr::new()
      .with_engine(PaddleEngine::from_models_dir(&request.models)?)
      .recognize(
        &OcrRequest::new(pixels)
          .with_transform(to_points)
          .with_options(options),
      )?,
  )
}

fn write_pixels(image: &Bitmap, request: &Request) -> std::io::Result<()> {
  let mut rgb = Vec::with_capacity(image.data.len());
  for [red, green, blue, _] in image.data.as_chunks::<RGBA_BYTES>().0 {
    rgb.extend_from_slice(&[*red, *green, *blue]);
  }
  let mut file = File::create_new(&request.output)?;
  file.write_all(&rgb)?;
  file.sync_data()
}

fn report(page: usize, image: &Bitmap, text: &TextLayer) -> Value {
  let lines: Vec<Vec<Value>> = text
    .blocks
    .iter()
    .flat_map(|block| &block.lines)
    .map(|line| {
      line
        .words
        .iter()
        .map(|word| {
          json!({
              "text": word.text,
              "quad": corners(&word.quad),
              "confidence": rounded(word.confidence, 1000.0),
          })
        })
        .collect()
    })
    .collect();
  json!({
      "schema": SCHEMA,
      "darkline": DARKLINE_VERSION,
      "engine": text.engine,
      "page": page,
      "width": image.width,
      "height": image.height,
      "wordCount": lines.iter().map(Vec::len).sum::<usize>(),
      "lines": lines,
  })
}

/// In points from the top left of the page, in reading order.
fn corners(quad: &Quad) -> [[f32; 2]; 4] {
  quad
    .0
    .map(|point| [rounded(point.x, 100.0), rounded(point.y, 100.0)])
}

fn rounded(value: f32, steps: f32) -> f32 {
  (value * steps).round() / steps
}

#[expect(
  clippy::as_conversions,
  clippy::cast_precision_loss,
  reason = "page sizes in pixels are far below 2^24"
)]
const fn as_f32(value: u32) -> f32 {
  value as f32
}
