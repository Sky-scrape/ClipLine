use crate::models::LinkMetadata;
use std::io::Read;
use std::time::Duration;

pub fn is_valid_http_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains(char::is_whitespace) {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    (lower.starts_with("http://") && trimmed.len() > 7)
        || (lower.starts_with("https://") && trimmed.len() > 8)
}

pub fn extract_domain(url: &str) -> String {
    let without_scheme = url
        .trim()
        .split_once("://")
        .map(|(_, rest)| rest)
        .unwrap_or(url.trim());
    without_scheme
        .split(['/', '?', '#'])
        .next()
        .filter(|s| !s.is_empty())
        .unwrap_or(url.trim())
        .to_string()
}

fn decode_html_entities(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ")
}

fn extract_html_title(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let start_tag_idx = lower.find("<title")?;
    let after_open = &html[start_tag_idx..];
    let gt_offset = after_open.find('>')?;
    let content_start = start_tag_idx + gt_offset + 1;
    let rest_lower = &lower[content_start..];
    let end_offset = rest_lower.find("</title>")?;
    let raw_title = &html[content_start..content_start + end_offset];
    let cleaned = decode_html_entities(raw_title)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned)
    }
}

pub fn fetch_link_metadata(url: &str) -> Result<LinkMetadata, String> {
    let trimmed = url.trim().to_string();
    if !is_valid_http_url(&trimmed) {
        return Err("仅支持 http:// 或 https:// 链接".to_string());
    }
    let fallback_domain = extract_domain(&trimmed);

    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(3))
        .build();

    let title = match agent
        .get(&trimmed)
        .set("User-Agent", "Mozilla/5.0 ClipLine/1.0")
        .call()
    {
        Ok(resp) => {
            let mut buf = Vec::with_capacity(65536);
            let _ = resp.into_reader().take(65536).read_to_end(&mut buf);
            let html = String::from_utf8_lossy(&buf);
            extract_html_title(&html).unwrap_or_else(|| fallback_domain.clone())
        }
        Err(_) => fallback_domain.clone(),
    };

    Ok(LinkMetadata {
        url: trimmed,
        title,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_http_and_https_urls() {
        assert!(is_valid_http_url("https://example.com"));
        assert!(is_valid_http_url("http://localhost:1420/path?a=1"));
        assert!(!is_valid_http_url("ftp://example.com"));
        assert!(!is_valid_http_url("https://example.com extra text"));
        assert!(!is_valid_http_url("not a url"));
        assert!(!is_valid_http_url("http://"));
    }

    #[test]
    fn extracts_domain_cleanly() {
        assert_eq!(extract_domain("https://github.com/tauri-apps/tauri"), "github.com");
        assert_eq!(extract_domain("http://127.0.0.1:8080/test?x=1#top"), "127.0.0.1:8080");
    }

    #[test]
    fn extracts_and_decodes_html_title() {
        let html = r#"<html><head><TITLE lang="zh"> ClipLine &amp; Tauri &#39;Test&#39; </title></head></html>"#;
        assert_eq!(
            extract_html_title(html),
            Some("ClipLine & Tauri 'Test'".to_string())
        );
        assert_eq!(extract_html_title("<html><body>No title</body></html>"), None);
    }
}
