//! 装配 Tauri，并在启用账户功能时校验和生成账户协议常量。

use std::{collections::BTreeMap, env, fmt::Write, fs, io, path::PathBuf};

use serde::{de::DeserializeOwned, Deserialize};
use url::Url;

const ENDPOINTS: &str = "MSL_ACCOUNT_ENDPOINTS_JSON";
const RESPONSE_FIELDS: &str = "MSL_ACCOUNT_RESPONSE_FIELDS_JSON";
const CLIENT_PARAMS: &str = "MSL_ACCOUNT_CLIENT_PARAMS_JSON";
const CONFIG_NAMES: [&str; 3] = [ENDPOINTS, RESPONSE_FIELDS, CLIENT_PARAMS];

const ENDPOINT_KEYS: &[&str] = &[
    "ACCOUNT_DETAILS_PATH",
    "API_BASE_URL",
    "CONNECTIONS_PATH",
    "DEVICE_AUTHORIZATION_PATH",
    "EPIC_BASE_URL",
    "EPIC_CONNECT_PATH",
    "EPIC_DISCONNECT_PATH",
    "EPIC_VERIFICATION_URL",
    "EULA_PATH",
    "NEWSLETTER_STATUS_PATH",
    "NEWSLETTER_SUBSCRIBE_PATH",
    "REGISTER_PATH",
    "SESSION_PATH",
    "STEAM_CONNECT_PATH",
    "STEAM_DISCONNECT_PATH",
    "TOKEN_PATH",
];

const RESPONSE_KEYS: &[&str] = &[
    "BINDINGS_LIST",
    "BINDING_LINKED",
    "BINDING_LINKED_MARKER",
    "BINDING_PROVIDER",
    "BINDING_USER_ID",
    "DEVICE_CODE",
    "DEVICE_COMPLETE_URI",
    "DEVICE_INTERVAL",
    "DEVICE_TTL",
    "DEVICE_USER_CODE",
    "DEVICE_VERIFICATION_URI",
    "EPIC_ERROR_CODE",
    "EPIC_ID_TOKEN",
    "EULA_BODY",
    "EULA_DOCUMENTS",
    "EULA_DOCUMENT_TYPE",
    "EULA_LINK",
    "NEWSLETTER_STATUS",
    "NEWSLETTER_STATUS_VALUE",
    "NEWSLETTER_SUBSCRIBED",
    "PROFILE_COUNTRY",
    "PROFILE_CREATED",
    "PROFILE_EMAIL",
    "PROFILE_LANGUAGE",
    "PROFILE_NAME",
    "PROFILE_OBJECT",
    "PROFILE_USER_ID",
    "SESSION_EXPIRY",
    "SESSION_OBJECT",
    "SESSION_REFRESH_TOKEN",
    "SESSION_TOKEN",
    "SESSION_TRUST",
    "SESSION_TRUST_NAME",
    "SESSION_TTL",
    "SESSION_USER_ID",
];

const CLIENT_KEYS: &[&str] = &["EPIC_CLIENT_ID", "EPIC_CLIENT_SECRET", "HAWK_SALT"];

fn main() {
    configure_accounts();
    embed_steam_dll();
    // Windows 的加载窗口从 EXE 读取图标，修改 ICO 后需要重新编译内嵌资源。
    println!("cargo:rerun-if-changed=icons/icon.ico");
    tauri_build::build();
}

const STEAM_DLL_PATH: &str = "native/steam_api64.dll";

/// 把 Steamworks redistributable 以字节常量内嵌进账户模块（steam_dll.rs）。
///
/// 这个 DLL 是便携版「单 exe」分发的前提：安装器版由 bundle.resources 把同一份
/// 文件落到 exe 旁，便携版没有随包文件，只能由程序运行时把内嵌字节释放到 exe 目录。
/// 文件缺席时生成空常量（`None` 形态），构建不失败——accounts feature 的 CI 构建不带
/// 这个二进制，Steam 绑定运行时报「安装包不完整」；macOS 不加载该库，同样走空常量。
fn embed_steam_dll() {
    let manifest_dir =
        PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").expect("Cargo 未设置 CARGO_MANIFEST_DIR"));
    let dll_file = manifest_dir.join(STEAM_DLL_PATH);
    println!("cargo:rerun-if-changed={}", dll_file.display());

    let is_windows = env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows");
    let embedded =
        env::var_os("CARGO_FEATURE_ACCOUNTS").is_some() && is_windows && dll_file.is_file();

    if embedded {
        // 显式写失败原因：读取失败是分发事故（文件在上一刻还在），静默降级会让
        // 便携版发出去才报缺 DLL。
        fs::metadata(&dll_file)
            .unwrap_or_else(|error| panic!("读取 {STEAM_DLL_PATH} 失败：{error}"));
        let source = format!(
            "const EMBEDDED_STEAM_DLL_BYTES: &[u8] = include_bytes!({dll_file:?});\n\
             pub const EMBEDDED_STEAM_DLL: Option<&[u8]> = Some(EMBEDDED_STEAM_DLL_BYTES);\n",
            dll_file = dll_file.display().to_string()
        );
        let output_dir = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo 未设置 OUT_DIR"));
        fs::write(output_dir.join("steam_dll.rs"), source).expect("写入 steam_dll.rs 失败");
    } else {
        let output_dir = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo 未设置 OUT_DIR"));
        fs::write(
            output_dir.join("steam_dll.rs"),
            "pub const EMBEDDED_STEAM_DLL: Option<&[u8]> = None;\n",
        )
        .expect("写入 steam_dll.rs 失败");
    }
}

fn configure_accounts() {
    if env::var_os("CARGO_FEATURE_ACCOUNTS").is_none() {
        return;
    }

    let inputs = load_inputs();
    let is_release = env::var("PROFILE").as_deref() == Ok("release");
    let is_configured = !inputs.is_empty() || is_release;

    let endpoints: BTreeMap<String, String> =
        read_mapping(&inputs, ENDPOINTS, ENDPOINT_KEYS, is_configured);
    let fields: BTreeMap<String, Vec<String>> =
        read_mapping(&inputs, RESPONSE_FIELDS, RESPONSE_KEYS, is_configured);
    let client: BTreeMap<String, String> =
        read_mapping(&inputs, CLIENT_PARAMS, CLIENT_KEYS, is_configured);

    let mut source = format!("pub const IS_CONFIGURED: bool = {is_configured};\n");
    for &key in ENDPOINT_KEYS {
        let value = endpoints.get(key).map_or("", String::as_str);
        if is_configured && !valid_endpoint(key, value) {
            panic!("{ENDPOINTS}：无效的端点 {key}");
        }
        writeln!(source, "pub const {key}: &str = {value:?};").unwrap();
    }
    for &key in RESPONSE_KEYS {
        let aliases = fields.get(key).map_or(&[][..], Vec::as_slice);
        if is_configured && (aliases.is_empty() || aliases.iter().any(|name| !nonempty(name))) {
            panic!("{RESPONSE_FIELDS}：{key} 需要非空的字段名数组");
        }
        writeln!(source, "pub const {key}: &[&str] = &{aliases:?};").unwrap();
    }
    for &key in CLIENT_KEYS {
        let value = client.get(key).map_or("", String::as_str);
        if is_configured && !nonempty(value) {
            panic!("{CLIENT_PARAMS}：{key} 需要非空字符串");
        }
        writeln!(source, "pub const {key}: &str = {value:?};").unwrap();
    }

    let output_dir = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo 未设置 OUT_DIR"));
    fs::write(output_dir.join("account_protocol.rs"), source).expect("写入账户协议常量失败");
}

fn load_inputs() -> BTreeMap<String, String> {
    let env_path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.env");
    println!("cargo:rerun-if-changed={}", env_path.display());

    let mut inputs = BTreeMap::new();
    for name in CONFIG_NAMES {
        println!("cargo:rerun-if-env-changed={name}");
        match env::var(name) {
            Ok(value) => {
                inputs.insert(name.to_string(), value);
            }
            Err(env::VarError::NotPresent) => {}
            Err(env::VarError::NotUnicode(_)) => panic!("{name}：需要 UTF-8 字符串"),
        }
    }
    if inputs.len() == CONFIG_NAMES.len() {
        return inputs;
    }

    let env_text = match fs::read_to_string(env_path) {
        Ok(text) => text,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return inputs,
        Err(_) => panic!("读取仓库根目录 .env 失败"),
    };
    let env_text = env_text.strip_prefix('\u{feff}').unwrap_or(&env_text);
    for entry in dotenvy::from_read_iter(env_text.as_bytes()) {
        let (name, value) = entry.unwrap_or_else(|_| panic!("仓库根目录 .env 格式无效"));
        if CONFIG_NAMES.contains(&name.as_str()) {
            inputs.entry(name).or_insert(value);
        }
    }
    inputs
}

fn read_mapping<T: DeserializeOwned>(
    inputs: &BTreeMap<String, String>,
    name: &str,
    keys: &[&str],
    is_required: bool,
) -> BTreeMap<String, T> {
    if !is_required {
        return BTreeMap::new();
    }

    // 构建日志只记录定义在源码里的键。解析错误可能引用输入值。
    let raw = inputs
        .get(name)
        .unwrap_or_else(|| panic!("缺少有效环境变量 {name}"));
    let mut deserializer = serde_json::Deserializer::from_str(raw);
    let values = BTreeMap::deserialize(&mut deserializer)
        .and_then(|values| deserializer.end().map(|()| values))
        .unwrap_or_else(|_| panic!("{name}：需要有效的 JSON 映射"));
    for &key in keys {
        if !values.contains_key(key) {
            panic!("{name}：缺少 {key}");
        }
    }
    if values.len() != keys.len() {
        panic!("{name}：存在未定义的键");
    }
    values
}

fn valid_endpoint(key: &str, value: &str) -> bool {
    if !nonempty(value)
        || value
            .chars()
            .any(|ch| ch.is_whitespace() || ch.is_control())
    {
        return false;
    }
    if key.ends_with("_PATH") {
        return value.starts_with('/')
            && !value.starts_with("//")
            && !value.contains(['?', '#', '\\']);
    }
    Url::parse(value).is_ok_and(|url| {
        url.scheme() == "https"
            && url.has_host()
            && url.username().is_empty()
            && url.password().is_none()
            && url.fragment().is_none()
            && (key == "EPIC_VERIFICATION_URL" || (url.query().is_none() && !value.ends_with('/')))
    })
}

fn nonempty(value: &str) -> bool {
    !value.trim().is_empty()
}
