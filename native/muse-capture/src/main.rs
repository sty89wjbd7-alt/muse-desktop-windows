// muse-capture: HDR-aware screen capture for Muse Desktop (Windows).
//
// Captures one display via DXGI Desktop Duplication, preferring the
// R16G16B16A16_FLOAT format (scRGB) when HDR/Advanced Color is active.
// HDR float frames are normalized by the display's SDRWhiteLevel
// (QueryDisplayConfig + DISPLAYCONFIG_DEVICE_INFO_GET_SDR_WHITE_LEVEL)
// and encoded to standard sRGB, so the resulting BMP looks consistent
// whether Windows HDR is on or off and across SDR brightness slider levels.
// Non-HDR displays capture directly in 8-bit BGRA.
//
// Usage:
//   muse-capture.exe                 capture display under the cursor -> BMP on stdout
//   muse-capture.exe --out f.bmp     capture to a file instead
//   muse-capture.exe --index 1       capture DXGI output #1
//   muse-capture.exe --point X Y     capture the output containing point (physical px)
//   muse-capture.exe --info          JSON list of outputs on stdout, no capture
// Diagnostics (chosen output, format, color space, white level) go to stderr as one JSON line.

use std::env;
use std::io::Write;
use std::process::exit;
use std::thread::sleep;
use std::time::Duration;

use windows::core::Interface;
use windows::Win32::Devices::Display::{
    DisplayConfigGetDeviceInfo, GetDisplayConfigBufferSizes, QueryDisplayConfig,
    DISPLAYCONFIG_DEVICE_INFO_GET_ADVANCED_COLOR_INFO,
    DISPLAYCONFIG_DEVICE_INFO_GET_SDR_WHITE_LEVEL, DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME,
    DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO, DISPLAYCONFIG_MODE_INFO, DISPLAYCONFIG_PATH_INFO,
    DISPLAYCONFIG_SDR_WHITE_LEVEL, DISPLAYCONFIG_SOURCE_DEVICE_NAME, QDC_ONLY_ACTIVE_PATHS,
};
use windows::Win32::Foundation::{POINT, RECT};
use windows::Win32::Graphics::Direct3D::{
    D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_UNKNOWN, D3D_FEATURE_LEVEL_11_0,
};
use windows::Win32::Graphics::Direct3D11::{
    D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Resource, ID3D11Texture2D,
    D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAPPED_SUBRESOURCE,
    D3D11_MAP_READ, D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
};
use windows::Win32::Graphics::Dxgi::Common::{
    DXGI_COLOR_SPACE_RGB_FULL_G10_NONE_P709, DXGI_COLOR_SPACE_RGB_FULL_G2084_NONE_P2020,
    DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_FORMAT_R16G16B16A16_FLOAT,
};
use windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory1, IDXGIAdapter, IDXGIAdapter1, IDXGIFactory1, IDXGIOutput, IDXGIOutput1,
    IDXGIOutput5, IDXGIOutput6, IDXGIOutputDuplication, IDXGIResource, DXGI_ERROR_ACCESS_LOST,
    DXGI_ERROR_UNSUPPORTED, DXGI_ERROR_WAIT_TIMEOUT, DXGI_OUTDUPL_FRAME_INFO, DXGI_OUTPUT_DESC,
};
use windows::Win32::Foundation::E_INVALIDARG;
use windows::Win32::UI::HiDpi::{
    SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
};
use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;

struct Args {
    info: bool,
    out: Option<String>,
    index: Option<u32>,
    point: Option<(i32, i32)>,
}

fn parse_args() -> Args {
    let mut a = Args {
        info: false,
        out: None,
        index: None,
        point: None,
    };
    let argv: Vec<String> = env::args().collect();
    let mut i = 1;
    while i < argv.len() {
        match argv[i].as_str() {
            "--info" => a.info = true,
            "--out" => {
                i += 1;
                a.out = argv.get(i).cloned();
            }
            "--index" => {
                i += 1;
                a.index = argv.get(i).and_then(|v| v.parse().ok());
            }
            "--point" => {
                let x = argv.get(i + 1).and_then(|v| v.parse().ok());
                let y = argv.get(i + 2).and_then(|v| v.parse().ok());
                if let (Some(x), Some(y)) = (x, y) {
                    a.point = Some((x, y));
                }
                i += 2;
            }
            _ => {}
        }
        i += 1;
    }
    a
}

fn output_name(desc: &DXGI_OUTPUT_DESC) -> String {
    let end = desc
        .DeviceName
        .iter()
        .position(|&c| c == 0)
        .unwrap_or(desc.DeviceName.len());
    String::from_utf16_lossy(&desc.DeviceName[..end])
}

#[derive(Default)]
struct DisplayColorInfo {
    advanced_color_supported: bool,
    advanced_color_enabled: bool,
    sdr_white_level_raw: Option<u32>,
    sdr_scale: Option<f32>,
    sdr_white_nits: Option<f32>,
}

/// Query Advanced Color state and SDR white level for a display GDI name
/// (e.g. "\\.\DISPLAY1") via DisplayConfig APIs.
///
/// Per Microsoft docs, `DISPLAYCONFIG_SDR_WHITE_LEVEL::SDRWhiteLevel` is
/// `(nits / 80.0) * 1000` (e.g. 1000 = 1.0x = 80 nits, 3000 = 3.0x = 240 nits).
fn query_display_color_info(device_name: &str) -> DisplayColorInfo {
    let mut out = DisplayColorInfo::default();
    unsafe {
        let mut num_paths: u32 = 0;
        let mut num_modes: u32 = 0;
        if GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut num_paths, &mut num_modes).is_err()
        {
            return out;
        }
        if num_paths == 0 {
            return out;
        }
        let mut paths = vec![DISPLAYCONFIG_PATH_INFO::default(); num_paths as usize];
        let mut modes = vec![DISPLAYCONFIG_MODE_INFO::default(); num_modes as usize];
        if QueryDisplayConfig(
            QDC_ONLY_ACTIVE_PATHS,
            &mut num_paths,
            paths.as_mut_ptr(),
            &mut num_modes,
            modes.as_mut_ptr(),
            None,
        )
        .is_err()
        {
            return out;
        }
        paths.truncate(num_paths as usize);

        for p in &paths {
            let mut src = DISPLAYCONFIG_SOURCE_DEVICE_NAME::default();
            src.header.r#type = DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME;
            src.header.size = std::mem::size_of::<DISPLAYCONFIG_SOURCE_DEVICE_NAME>() as u32;
            src.header.adapterId = p.sourceInfo.adapterId;
            src.header.id = p.sourceInfo.id;
            if DisplayConfigGetDeviceInfo(&mut src.header) != 0 {
                continue;
            }
            let end = src
                .viewGdiDeviceName
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(src.viewGdiDeviceName.len());
            let src_name = String::from_utf16_lossy(&src.viewGdiDeviceName[..end]);
            if src_name != device_name {
                continue;
            }

            let mut aci = DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO::default();
            aci.header.r#type = DISPLAYCONFIG_DEVICE_INFO_GET_ADVANCED_COLOR_INFO;
            aci.header.size = std::mem::size_of::<DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO>() as u32;
            aci.header.adapterId = p.targetInfo.adapterId;
            aci.header.id = p.targetInfo.id;
            if DisplayConfigGetDeviceInfo(&mut aci.header) == 0 {
                let bits = aci.Anonymous.value;
                out.advanced_color_supported = (bits & 0x1) != 0;
                out.advanced_color_enabled = (bits & 0x2) != 0;
            }

            let mut sdr = DISPLAYCONFIG_SDR_WHITE_LEVEL::default();
            sdr.header.r#type = DISPLAYCONFIG_DEVICE_INFO_GET_SDR_WHITE_LEVEL;
            sdr.header.size = std::mem::size_of::<DISPLAYCONFIG_SDR_WHITE_LEVEL>() as u32;
            sdr.header.adapterId = p.targetInfo.adapterId;
            sdr.header.id = p.targetInfo.id;
            if DisplayConfigGetDeviceInfo(&mut sdr.header) == 0 && sdr.SDRWhiteLevel > 0 {
                let scale = sdr.SDRWhiteLevel as f32 / 1000.0;
                out.sdr_white_level_raw = Some(sdr.SDRWhiteLevel);
                out.sdr_scale = Some(scale);
                out.sdr_white_nits = Some(scale * 80.0);
            }
            break;
        }
    }
    out
}

#[inline]
fn f16_to_f32(h: u16) -> f32 {
    let sign = ((h >> 15) & 0x1) as u32;
    let exp = ((h >> 10) & 0x1f) as i32;
    let frac = (h & 0x3ff) as u32;
    let bits: u32 = if exp == 0 {
        if frac == 0 {
            sign << 31
        } else {
            let mut e = -14i32;
            let mut f = frac;
            while f & 0x400 == 0 {
                f <<= 1;
                e -= 1;
            }
            f &= 0x3ff;
            (sign << 31) | (((e + 127) as u32) << 23) | (f << 13)
        }
    } else if exp == 31 {
        (sign << 31) | (0xff << 23) | (frac << 13)
    } else {
        (sign << 31) | (((exp - 15 + 127) as u32) << 23) | (frac << 13)
    };
    f32::from_bits(bits)
}

const SRGB_LUT_SIZE: usize = 16384;

fn build_srgb_lut() -> Vec<u8> {
    let mut lut = Vec::with_capacity(SRGB_LUT_SIZE);
    let denom = (SRGB_LUT_SIZE - 1) as f32;
    for i in 0..SRGB_LUT_SIZE {
        let c = i as f32 / denom;
        let v = if c <= 0.0031308 {
            c * 12.92
        } else {
            1.055 * c.powf(1.0 / 2.4) - 0.055
        };
        lut.push((v * 255.0 + 0.5).clamp(0.0, 255.0) as u8);
    }
    lut
}

#[inline]
fn encode_srgb_lut(c: f32, lut: &[u8]) -> u8 {
    if !c.is_finite() || c <= 0.0 {
        return 0;
    }
    if c >= 1.0 {
        return 255;
    }
    let idx = (c * ((SRGB_LUT_SIZE - 1) as f32) + 0.5) as usize;
    lut[idx.min(SRGB_LUT_SIZE - 1)]
}

fn bmp_bytes(width: u32, height: u32, bgra_top_down: &[u8]) -> Vec<u8> {
    // Standard bottom-up 32bpp BMP.
    let row = (width * 4) as usize;
    let img_size = row * height as usize;
    let mut out = Vec::with_capacity(54 + img_size);
    out.extend_from_slice(b"BM");
    out.extend_from_slice(&(54u32 + img_size as u32).to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&54u32.to_le_bytes());
    out.extend_from_slice(&40u32.to_le_bytes());
    out.extend_from_slice(&(width as i32).to_le_bytes());
    out.extend_from_slice(&(height as i32).to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&32u16.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&(img_size as u32).to_le_bytes());
    out.extend_from_slice(&2835i32.to_le_bytes());
    out.extend_from_slice(&2835i32.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    for y in (0..height as usize).rev() {
        out.extend_from_slice(&bgra_top_down[y * row..(y + 1) * row]);
    }
    out
}

struct OutputInfo {
    index: u32,
    name: String,
    rect: RECT,
    hdr: bool,
    advanced_color_supported: bool,
    advanced_color_enabled: bool,
    color_space: i32,
    sdr_white_level_raw: Option<u32>,
    sdr_scale: Option<f32>,
    sdr_white_nits: Option<f32>,
}

fn collect_outputs(factory: &IDXGIFactory1) -> Vec<(IDXGIAdapter1, IDXGIOutput, OutputInfo)> {
    let mut result: Vec<(IDXGIAdapter1, IDXGIOutput, OutputInfo)> = Vec::new();
    unsafe {
        let mut ai = 0u32;
        loop {
            let adapter: IDXGIAdapter1 = match factory.EnumAdapters1(ai) {
                Ok(a) => a,
                Err(_) => break,
            };
            ai += 1;
            let mut oi = 0u32;
            loop {
                let output: IDXGIOutput = match adapter.EnumOutputs(oi) {
                    Ok(o) => o,
                    Err(_) => break,
                };
                oi += 1;
                if let Ok(desc) = output.GetDesc() {
                    if !desc.AttachedToDesktop.as_bool() {
                        continue;
                    }
                    let name = output_name(&desc);
                    let mut color_space = 0i32;
                    let mut dxgi_hdr = false;
                    if let Ok(o6) = output.cast::<IDXGIOutput6>() {
                        if let Ok(d1) = o6.GetDesc1() {
                            color_space = d1.ColorSpace.0;
                            dxgi_hdr = d1.ColorSpace == DXGI_COLOR_SPACE_RGB_FULL_G2084_NONE_P2020
                                || d1.ColorSpace == DXGI_COLOR_SPACE_RGB_FULL_G10_NONE_P709;
                        }
                    }
                    let dc = query_display_color_info(&name);
                    let hdr = dxgi_hdr || dc.advanced_color_enabled;
                    let index = result.len() as u32;
                    result.push((
                        adapter.clone(),
                        output,
                        OutputInfo {
                            index,
                            name,
                            rect: desc.DesktopCoordinates,
                            hdr,
                            advanced_color_supported: dc.advanced_color_supported,
                            advanced_color_enabled: dc.advanced_color_enabled,
                            color_space,
                            sdr_white_level_raw: dc.sdr_white_level_raw,
                            sdr_scale: dc.sdr_scale,
                            sdr_white_nits: dc.sdr_white_nits,
                        },
                    ));
                }
            }
        }
    }
    result
}

fn json_escape(s: &str) -> String {
    s.replace('\\', "\\\\").replace('"', "\\\"")
}

fn opt_u32_json(v: Option<u32>) -> String {
    v.map(|x| x.to_string()).unwrap_or_else(|| "null".into())
}

fn opt_f32_json(v: Option<f32>, prec: usize) -> String {
    v.map(|x| format!("{x:.prec$}"))
        .unwrap_or_else(|| "null".into())
}

fn main() {
    let dpi_aware = unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2).is_ok() };
    let args = parse_args();
    unsafe {
        let factory: IDXGIFactory1 = match CreateDXGIFactory1() {
            Ok(f) => f,
            Err(e) => {
                eprintln!("CreateDXGIFactory1 failed: {e}");
                exit(2);
            }
        };
        let outputs = collect_outputs(&factory);
        if outputs.is_empty() {
            eprintln!("no desktop outputs");
            exit(2);
        }

        if args.info {
            let mut parts = Vec::new();
            for (_, _, o) in &outputs {
                parts.push(format!(
                    "{{\"index\":{},\"name\":\"{}\",\"left\":{},\"top\":{},\"right\":{},\"bottom\":{},\"width\":{},\"height\":{},\"hdr\":{},\"advancedColorSupported\":{},\"advancedColorEnabled\":{},\"colorSpace\":{},\"sdrWhiteLevel\":{},\"sdrScale\":{},\"sdrWhiteNits\":{},\"dpiAware\":{}}}",
                    o.index,
                    json_escape(&o.name),
                    o.rect.left,
                    o.rect.top,
                    o.rect.right,
                    o.rect.bottom,
                    o.rect.right - o.rect.left,
                    o.rect.bottom - o.rect.top,
                    o.hdr,
                    o.advanced_color_supported,
                    o.advanced_color_enabled,
                    o.color_space,
                    opt_u32_json(o.sdr_white_level_raw),
                    opt_f32_json(o.sdr_scale, 3),
                    opt_f32_json(o.sdr_white_nits, 1),
                    dpi_aware
                ));
            }
            println!("[{}]", parts.join(","));
            return;
        }

        let chosen = if let Some(idx) = args.index {
            outputs.iter().find(|(_, _, o)| o.index == idx)
        } else {
            let pt = if let Some(p) = args.point {
                p
            } else {
                let mut p = POINT::default();
                let _ = GetCursorPos(&mut p);
                (p.x, p.y)
            };
            outputs
                .iter()
                .find(|(_, _, o)| {
                    pt.0 >= o.rect.left
                        && pt.0 < o.rect.right
                        && pt.1 >= o.rect.top
                        && pt.1 < o.rect.bottom
                })
                .or_else(|| outputs.first())
        };
        let (adapter, output, info) = match chosen {
            Some(t) => t,
            None => {
                eprintln!("target output not found");
                exit(2);
            }
        };

        match capture(adapter, output, info) {
            Ok(cap) => {
                let nits_used = cap.scale_used.map(|s| s * 80.0).or(info.sdr_white_nits);
                let dup1_err_json = cap
                    .dup1_err
                    .as_ref()
                    .map(|s| format!("\"{}\"", json_escape(s)))
                    .unwrap_or_else(|| "null".into());
                eprintln!(
                    "{{\"index\":{},\"name\":\"{}\",\"left\":{},\"top\":{},\"right\":{},\"bottom\":{},\"width\":{},\"height\":{},\"format\":\"{}\",\"hdr\":{},\"advancedColorEnabled\":{},\"colorSpace\":{},\"sdrWhiteLevel\":{},\"sdrScale\":{},\"sdrWhiteNits\":{},\"dpiAware\":{},\"dupPath\":\"{}\",\"dup1Err\":{},\"emptyRetries\":{},\"hdrFormatRetries\":{}}}",
                    info.index,
                    json_escape(&info.name),
                    info.rect.left,
                    info.rect.top,
                    info.rect.right,
                    info.rect.bottom,
                    info.rect.right - info.rect.left,
                    info.rect.bottom - info.rect.top,
                    cap.format,
                    info.hdr,
                    info.advanced_color_enabled,
                    info.color_space,
                    opt_u32_json(info.sdr_white_level_raw),
                    opt_f32_json(cap.scale_used.or(info.sdr_scale), 3),
                    opt_f32_json(nits_used, 1),
                    dpi_aware,
                    cap.dup_path,
                    dup1_err_json,
                    cap.empty_retries,
                    cap.hdr_format_retries
                );
                match &args.out {
                    Some(path) => {
                        if let Err(e) = std::fs::write(path, &cap.bmp) {
                            eprintln!("write failed: {e}");
                            exit(3);
                        }
                    }
                    None => {
                        let stdout = std::io::stdout();
                        let mut lock = stdout.lock();
                        if lock.write_all(&cap.bmp).is_err() {
                            exit(3);
                        }
                        let _ = lock.flush();
                    }
                }
            }
            Err(code) => {
                eprintln!("capture failed: {code}");
                exit(4);
            }
        }
    }
}

struct CaptureResult {
    bmp: Vec<u8>,
    format: &'static str,
    scale_used: Option<f32>,
    dup_path: &'static str,
    dup1_err: Option<String>,
    empty_retries: u32,
    hdr_format_retries: u32,
}

fn create_duplication(
    device: &ID3D11Device,
    output: &IDXGIOutput,
    want_hdr: bool,
) -> Result<(IDXGIOutputDuplication, &'static str, Option<String>), String> {
    unsafe {
        let mut last_err: Option<String> = None;
        if let Ok(output5) = output.cast::<IDXGIOutput5>() {
            if want_hdr {
                let fp16_only = [DXGI_FORMAT_R16G16B16A16_FLOAT];
                for attempt in 0..4 {
                    match output5.DuplicateOutput1(device, 0, &fp16_only) {
                        Ok(d) => return Ok((d, "dup1_fp16_only", last_err)),
                        Err(e) => {
                            last_err = Some(format!("fp16_only: {e}"));
                            if e.code() == E_INVALIDARG || e.code() == DXGI_ERROR_UNSUPPORTED {
                                break;
                            }
                            if attempt < 3 {
                                sleep(Duration::from_millis(80));
                            }
                        }
                    }
                }
                let fp16_list = [DXGI_FORMAT_R16G16B16A16_FLOAT, DXGI_FORMAT_B8G8R8A8_UNORM];
                for attempt in 0..2 {
                    match output5.DuplicateOutput1(device, 0, &fp16_list) {
                        Ok(d) => return Ok((d, "dup1_fp16_list", last_err)),
                        Err(e) => {
                            last_err = Some(format!("fp16_list: {e}"));
                            if attempt == 0 {
                                sleep(Duration::from_millis(80));
                            }
                        }
                    }
                }
            } else {
                let sdr_only = [DXGI_FORMAT_B8G8R8A8_UNORM];
                match output5.DuplicateOutput1(device, 0, &sdr_only) {
                    Ok(d) => return Ok((d, "dup1_sdr", None)),
                    Err(e) => {
                        last_err = Some(format!("sdr: {e}"));
                    }
                }
            }
        }
        let output1: IDXGIOutput1 = output.cast().map_err(|e| format!("cast Output1: {e}"))?;
        let d = output1
            .DuplicateOutput(device)
            .map_err(|e| format!("DuplicateOutput: {e}"))?;
        Ok((
            d,
            if want_hdr { "dup0_fallback" } else { "dup0_sdr" },
            last_err,
        ))
    }
}

fn capture(
    adapter: &IDXGIAdapter1,
    output: &IDXGIOutput,
    info: &OutputInfo,
) -> Result<CaptureResult, String> {
    unsafe {
        let mut device: Option<ID3D11Device> = None;
        let mut context: Option<ID3D11DeviceContext> = None;
        let mut level = D3D_FEATURE_LEVEL_11_0;
        let adapter_base = adapter.cast::<IDXGIAdapter>().ok();
        let res = if let Some(ref ad) = adapter_base {
            D3D11CreateDevice(
                ad,
                D3D_DRIVER_TYPE_UNKNOWN,
                None,
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                Some(&[D3D_FEATURE_LEVEL_11_0]),
                D3D11_SDK_VERSION,
                Some(&mut device),
                Some(&mut level),
                Some(&mut context),
            )
        } else {
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_HARDWARE,
                None,
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                Some(&[D3D_FEATURE_LEVEL_11_0]),
                D3D11_SDK_VERSION,
                Some(&mut device),
                Some(&mut level),
                Some(&mut context),
            )
        };
        res.map_err(|e| format!("D3D11CreateDevice: {e}"))?;
        let device = device.ok_or("no d3d device")?;
        let context = context.ok_or("no d3d context")?;

        let (mut duplication, mut dup_path, mut dup1_err) =
            create_duplication(&device, output, info.hdr)?;

        // Acquire a valid presented frame with retries for initial empty frames,
        // static desktop timeouts, transient access-lost errors, and transient
        // non-float frames on HDR displays.
        let mut empty_retries = 0u32;
        let mut timeout_retries = 0u32;
        let mut access_retries = 0u32;
        let mut hdr_format_retries = 0u32;
        let (frame_tex, is_float) = loop {
            let mut finfo = DXGI_OUTDUPL_FRAME_INFO::default();
            let mut resource: Option<IDXGIResource> = None;
            match duplication.AcquireNextFrame(250, &mut finfo, &mut resource) {
                Ok(()) => {
                    if finfo.AccumulatedFrames == 0
                        && finfo.LastPresentTime == 0
                        && empty_retries < 8
                    {
                        empty_retries += 1;
                        let _ = duplication.ReleaseFrame();
                        sleep(Duration::from_millis(50));
                        continue;
                    }
                    let res = resource.ok_or("no resource")?;
                    let tex: ID3D11Texture2D =
                        res.cast().map_err(|e| format!("cast texture: {e}"))?;
                    let mut d = D3D11_TEXTURE2D_DESC::default();
                    tex.GetDesc(&mut d);
                    let f = d.Format == DXGI_FORMAT_R16G16B16A16_FLOAT;
                    if info.hdr && !f && hdr_format_retries < 4 {
                        hdr_format_retries += 1;
                        let _ = duplication.ReleaseFrame();
                        if hdr_format_retries == 2 && dup_path != "dup1_fp16_only" {
                            drop(duplication);
                            let next = create_duplication(&device, output, info.hdr)?;
                            duplication = next.0;
                            dup_path = next.1;
                            if next.2.is_some() {
                                dup1_err = next.2;
                            }
                        }
                        sleep(Duration::from_millis(80));
                        continue;
                    }
                    break (tex, f);
                }
                Err(e) if e.code() == DXGI_ERROR_WAIT_TIMEOUT => {
                    timeout_retries += 1;
                    if timeout_retries >= 6 {
                        return Err("acquire timeout".into());
                    }
                    sleep(Duration::from_millis(60));
                }
                Err(e) if e.code() == DXGI_ERROR_ACCESS_LOST => {
                    access_retries += 1;
                    if access_retries >= 3 {
                        return Err("access lost".into());
                    }
                    let next = create_duplication(&device, output, info.hdr)?;
                    duplication = next.0;
                    dup_path = next.1;
                    if next.2.is_some() {
                        dup1_err = next.2;
                    }
                    sleep(Duration::from_millis(80));
                }
                Err(e) => return Err(format!("AcquireNextFrame: {e}")),
            }
        };

        let mut desc = D3D11_TEXTURE2D_DESC::default();
        frame_tex.GetDesc(&mut desc);
        let width = desc.Width;
        let height = desc.Height;

        let mut staging_desc = desc;
        staging_desc.Usage = D3D11_USAGE_STAGING;
        staging_desc.BindFlags = 0;
        staging_desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
        staging_desc.MiscFlags = 0;
        let mut staging: Option<ID3D11Texture2D> = None;
        device
            .CreateTexture2D(&staging_desc, None, Some(&mut staging))
            .map_err(|e| format!("staging: {e}"))?;
        let staging = staging.ok_or("no staging texture")?;
        let staging_res: ID3D11Resource =
            staging.cast().map_err(|e| format!("staging cast: {e}"))?;
        let frame_res: ID3D11Resource =
            frame_tex.cast().map_err(|e| format!("frame cast: {e}"))?;
        context.CopyResource(&staging_res, &frame_res);

        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        context
            .Map(&staging_res, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
            .map_err(|e| format!("Map: {e}"))?;
        let pitch = mapped.RowPitch as usize;
        let base = mapped.pData as *const u8;

        let mut scale_used: Option<f32> = None;
        let mut pixels = vec![0u8; (width * height * 4) as usize];
        if is_float {
            let scale = if info.hdr {
                info.sdr_scale.filter(|&s| s > 0.0).unwrap_or(1.0)
            } else {
                1.0
            };
            scale_used = Some(scale);
            let inv = 1.0f32 / scale;
            let lut = build_srgb_lut();
            for y in 0..height as usize {
                let rowp = base.add(y * pitch) as *const u16;
                let row_off = y * width as usize * 4;
                for x in 0..width as usize {
                    let i = row_off + x * 4;
                    let src_off = x * 4;
                    let r = f16_to_f32(*rowp.add(src_off)) * inv;
                    let g = f16_to_f32(*rowp.add(src_off + 1)) * inv;
                    let b = f16_to_f32(*rowp.add(src_off + 2)) * inv;
                    pixels[i] = encode_srgb_lut(b, &lut);
                    pixels[i + 1] = encode_srgb_lut(g, &lut);
                    pixels[i + 2] = encode_srgb_lut(r, &lut);
                    pixels[i + 3] = 255;
                }
            }
        } else {
            for y in 0..height as usize {
                let src = base.add(y * pitch);
                let dst = &mut pixels[y * width as usize * 4..(y + 1) * width as usize * 4];
                std::ptr::copy_nonoverlapping(src, dst.as_mut_ptr(), width as usize * 4);
                for px in dst.chunks_exact_mut(4) {
                    px[3] = 255;
                }
            }
        }
        context.Unmap(&staging_res, 0);
        let _ = duplication.ReleaseFrame();

        Ok(CaptureResult {
            bmp: bmp_bytes(width, height, &pixels),
            format: if is_float { "float16" } else { "bgra8" },
            scale_used,
            dup_path,
            dup1_err,
            empty_retries,
            hdr_format_retries,
        })
    }
}
