//! Interface language, independent of the language requested from YouTube.
//! Decoupled from gpui-kit for Tauri v2 + WebView2.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fmt::{Display, Write};
use std::sync::OnceLock;

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
pub enum AppLanguage {
    #[serde(rename = "en")]
    English,
    #[serde(rename = "es-419")]
    SpanishLatinAmerica,
    #[serde(rename = "ru")]
    Russian,
    #[serde(rename = "fr")]
    French,
    #[serde(rename = "az")]
    Azerbaijani,
    #[serde(rename = "uk")]
    Ukrainian,
    #[serde(rename = "kk")]
    Kazakh,
    #[serde(rename = "de")]
    German,
    #[serde(rename = "tr")]
    Turkish,
    #[serde(rename = "vi")]
    Vietnamese,
    #[serde(rename = "ja")]
    Japanese,
    #[default]
    #[serde(rename = "zh-CN")]
    ChineseSimplified,
    #[serde(rename = "zh-TW")]
    ChineseTraditional,
    #[serde(rename = "ar")]
    Arabic,
    #[serde(rename = "pl")]
    Polish,
    #[serde(rename = "pt")]
    PortugueseBrazil,
}

impl AppLanguage {
    pub const OPTIONS: &[(Self, &str)] = &[
        (Self::English, "English"),
        (Self::ChineseSimplified, "简体中文"),
    ];

    pub fn code(self) -> &'static str {
        match self {
            Self::English => "en",
            Self::SpanishLatinAmerica => "es-419",
            Self::Arabic => "ar",
            Self::Russian => "ru",
            Self::French => "fr",
            Self::Azerbaijani => "az",
            Self::Ukrainian => "uk",
            Self::Kazakh => "kk",
            Self::German => "de",
            Self::Turkish => "tr",
            Self::Vietnamese => "vi",
            Self::Japanese => "ja",
            Self::ChineseSimplified => "zh-CN",
            Self::ChineseTraditional => "zh-TW",
            Self::Polish => "pl",
            Self::PortugueseBrazil => "pt",
        }
    }

    fn catalog(self) -> Option<&'static Catalog> {
        static EN: Catalog = Catalog::new(include_str!("i18n/locales/en.json"));
        static ZH_CN: Catalog = Catalog::new(include_str!("i18n/locales/zh-CN.json"));

        match self {
            Self::ChineseSimplified => Some(&ZH_CN),
            Self::English => Some(&EN),
            _ => Some(&EN),
        }
    }

    fn translate(self, source: &str) -> &str {
        self.catalog()
            .and_then(|catalog| catalog.messages().get(source))
            .map(String::as_str)
            .unwrap_or(source)
    }
}

struct Catalog {
    source: &'static str,
    messages: OnceLock<HashMap<String, String>>,
}

impl Catalog {
    const fn new(source: &'static str) -> Self {
        Self {
            source,
            messages: OnceLock::new(),
        }
    }

    fn messages(&self) -> &HashMap<String, String> {
        self.messages.get_or_init(|| {
            serde_json::from_str(self.source).expect("valid embedded interface catalog")
        })
    }
}

pub fn language() -> AppLanguage {
    crate::store::settings_snapshot().app_language
}

pub fn t(source: &str) -> &str {
    language().translate(source)
}

/// No-op in Tauri v2 (replaces upstream `gpui_kit::component::set_locale`).
pub fn apply_component_locale() {}

pub fn catalog_json() -> Value {
    let lang = language();
    let map = lang
        .catalog()
        .map(|c| c.messages().clone())
        .unwrap_or_default();
    serde_json::json!({
        "language": lang.code(),
        "messages": map,
    })
}

pub fn format(source: &str, args: &[&dyn Display]) -> String {
    format_template(t(source), args)
}

fn format_template(template: &str, args: &[&dyn Display]) -> String {
    let mut message = String::with_capacity(template.len());
    let mut rest = template;
    while let Some((prefix, field_and_tail)) = rest.split_once('{') {
        let Some((field, tail)) = field_and_tail.split_once('}') else {
            break;
        };
        message.push_str(prefix);
        if let Some(value) = field
            .parse::<usize>()
            .ok()
            .and_then(|index| args.get(index))
        {
            let _ = write!(&mut message, "{value}");
        } else {
            message.push('{');
            message.push_str(field);
            message.push('}');
        }
        rest = tail;
    }
    message.push_str(rest);
    message
}

// Catalogs can reorder arguments. Apply Rust's numeric formats at the call site.
macro_rules! tf {
    ($source:expr $(, $arg:expr)* $(,)?) => {
        $crate::i18n::format($source, &[$(&($arg) as &dyn std::fmt::Display),*])
    };
}

pub(crate) use tf;
