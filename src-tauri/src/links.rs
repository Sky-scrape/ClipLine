use crate::models::{LinkMetadata, UpdateCheckResult};
use std::io::Read;
use std::time::Duration;

const GITHUB_OWNER: &str = "Sky-scrape";
const GITHUB_REPO: &str = "ClipLine";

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

fn parse_semver_tuple(raw: &str) -> (u64, u64, u64) {
    let clean = raw
        .trim()
        .trim_start_matches(['v', 'V'])
        .split(['-', '+'])
        .next()
        .unwrap_or("");
    let mut parts = clean.split('.').map(|p| p.parse::<u64>().unwrap_or(0));
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

pub fn is_newer_version(latest: &str, current: &str) -> bool {
    parse_semver_tuple(latest) > parse_semver_tuple(current)
}

fn extract_release_tag_from_location(location: &str) -> Option<String> {
    let (_, after) = location.split_once("/releases/tag/")?;
    let raw_tag = after
        .split(['?', '#', '/'])
        .next()
        .unwrap_or("")
        .trim()
        .trim_start_matches(['v', 'V']);
    if raw_tag.is_empty() {
        None
    } else {
        Some(raw_tag.to_string())
    }
}

fn check_for_updates_via_redirect(
    current_version: &str,
    releases_page: &str,
) -> Result<UpdateCheckResult, String> {
    let latest_url = format!("{releases_page}/latest");
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(6))
        .redirects(0)
        .build();

    match agent
        .get(&latest_url)
        .set("User-Agent", &format!("ClipLine/{current_version}"))
        .call()
    {
        Ok(resp) => {
            if let Some(location) = resp.header("location") {
                if let Some(tag) = extract_release_tag_from_location(location) {
                    let has_update = is_newer_version(&tag, current_version);
                    let release_url = if is_valid_http_url(location) {
                        location.to_string()
                    } else {
                        format!("{releases_page}/tag/v{tag}")
                    };
                    return Ok(UpdateCheckResult {
                        current_version: current_version.to_string(),
                        latest_version: Some(tag),
                        has_update,
                        release_url,
                        release_notes: None,
                    });
                }
                if location.trim_end_matches('/').ends_with("/releases") {
                    return Ok(UpdateCheckResult {
                        current_version: current_version.to_string(),
                        latest_version: None,
                        has_update: false,
                        release_url: releases_page.to_string(),
                        release_notes: None,
                    });
                }
            }
            Err("GitHub API 请求受限，请稍后再试".to_string())
        }
        Err(ureq::Error::Status(404, _)) => Ok(UpdateCheckResult {
            current_version: current_version.to_string(),
            latest_version: None,
            has_update: false,
            release_url: releases_page.to_string(),
            release_notes: None,
        }),
        Err(_) => Err("GitHub API 请求受限，请稍后再试".to_string()),
    }
}

pub fn check_for_updates(current_version: &str) -> Result<UpdateCheckResult, String> {
    let releases_page = format!("https://github.com/{GITHUB_OWNER}/{GITHUB_REPO}/releases");
    let api_url = format!(
        "https://api.github.com/repos/{GITHUB_OWNER}/{GITHUB_REPO}/releases/latest"
    );

    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(6))
        .build();

    match agent
        .get(&api_url)
        .set("User-Agent", &format!("ClipLine/{current_version}"))
        .set("Accept", "application/vnd.github+json")
        .call()
    {
        Ok(resp) => {
            let body = resp
                .into_string()
                .map_err(|e| format!("读取更新信息失败: {e}"))?;
            let json: serde_json::Value = serde_json::from_str(&body)
                .map_err(|e| format!("解析更新信息失败: {e}"))?;
            let tag = json
                .get("tag_name")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().trim_start_matches(['v', 'V']).to_string())
                .filter(|s| !s.is_empty());
            let html_url = json
                .get("html_url")
                .and_then(|v| v.as_str())
                .filter(|s| is_valid_http_url(s))
                .map(|s| s.to_string())
                .unwrap_or_else(|| releases_page.clone());
            let notes = json
                .get("body")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let has_update = tag
                .as_deref()
                .map(|latest| is_newer_version(latest, current_version))
                .unwrap_or(false);

            Ok(UpdateCheckResult {
                current_version: current_version.to_string(),
                latest_version: tag,
                has_update,
                release_url: html_url,
                release_notes: notes,
            })
        }
        Err(ureq::Error::Status(404, _)) => Ok(UpdateCheckResult {
            current_version: current_version.to_string(),
            latest_version: None,
            has_update: false,
            release_url: releases_page,
            release_notes: None,
        }),
        Err(ureq::Error::Status(403, _)) | Err(ureq::Error::Status(429, _)) => {
            check_for_updates_via_redirect(current_version, &releases_page)
        }
        Err(_) => Err("连接 GitHub 失败，请检查网络后重试".to_string()),
    }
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

    #[test]
    fn compares_semver_versions_cleanly() {
        assert!(is_newer_version("v0.2.0", "0.1.0"));
        assert!(is_newer_version("0.1.1", "0.1.0"));
        assert!(is_newer_version("1.0.0", "0.9.9"));
        assert!(!is_newer_version("v0.1.0", "0.1.0"));
        assert!(!is_newer_version("0.0.9", "0.1.0"));
    }

    #[test]
    fn extracts_release_tag_from_redirect_location() {
        assert_eq!(
            extract_release_tag_from_location(
                "https://github.com/Sky-scrape/ClipLine/releases/tag/v0.2.1"
            ),
            Some("0.2.1".to_string())
        );
        assert_eq!(
            extract_release_tag_from_location(
                "https://github.com/Sky-scrape/ClipLine/releases/tag/V1.0.0?ref=latest"
            ),
            Some("1.0.0".to_string())
        );
        assert_eq!(
            extract_release_tag_from_location("https://github.com/Sky-scrape/ClipLine/releases"),
            None
        );
    }
}
