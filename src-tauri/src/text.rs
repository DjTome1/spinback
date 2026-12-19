//! Errors shown to the user. This side does not know the language of the interface: a message
//! travels as its key and values, `\u{1}key\u{1f}value\u{1f}value\u{2}`, and the frontend
//! writes it with `native.<key>` of `src/locales/*.json` (`localizeNative`). It can sit inside
//! a longer text or be a value of another message.

use std::fmt::{Display, Write};

pub fn msg(key: &str, values: &[&dyn Display]) -> String {
    let mut out = format!("\u{1}{key}");
    for v in values {
        let _ = write!(out, "\u{1f}{v}");
    }
    out.push('\u{2}');
    out
}

#[cfg(test)]
mod tests {
    use super::msg;

    #[test]
    fn messages_carry_key_and_values() {
        assert_eq!(msg("noIndex", &[]), "\u{1}noIndex\u{2}");
        assert_eq!(
            msg("cannotRead", &[&"a.json", &5]),
            "\u{1}cannotRead\u{1f}a.json\u{1f}5\u{2}"
        );
    }
}
