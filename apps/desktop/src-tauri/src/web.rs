//! `swoop web`: a search, or a page as plain text, for the AIs that can't reach the web themselves.

use std::time::Duration;

const MAX_PAGE: u64 = 4 * 1024 * 1024;
const MAX_TEXT: usize = 40_000;

/// An address gives its page, anything else is searched for.
pub fn look_up(what: &str) -> Result<String, String> {
    let what = what.trim();
    if what.is_empty() {
        return Err("What should I look up? Words to search for, or a web address.".into());
    }
    if what.starts_with("https://") || what.starts_with("http://") {
        let (kind, body) = get(what)?;
        let text = if kind.contains("html") { text_of(&body) } else { body };
        let whole = text.chars().count();
        let shown: String = text.chars().take(MAX_TEXT).collect();
        return Ok(if whole > MAX_TEXT { format!("{shown}\n\n(the first {MAX_TEXT} of {whole} characters)") } else { shown });
    }
    let query: String = what.bytes().map(|b| if b.is_ascii_alphanumeric() { (b as char).to_string() } else { format!("%{b:02X}") }).collect();
    let found = results(&get(&format!("https://html.duckduckgo.com/html/?q={query}"))?.1);
    if found.is_empty() {
        return Err("The search found nothing, or the search site is busy. Try other words, or give an address you know.".into());
    }
    Ok(found.iter().map(|(title, url, about)| format!("{title}\n{url}\n{about}")).collect::<Vec<_>>().join("\n\n"))
}

fn get(url: &str) -> Result<(String, String), String> {
    let agent: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(20))).build().into();
    let mut response = agent
        .get(url)
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36")
        .call()
        .map_err(|error| match error {
            ureq::Error::StatusCode(code) => format!("{url} answered with HTTP {code}."),
            _ => format!("Couldn't reach {url}."),
        })?;
    let kind = response.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("text/html").to_string();
    if !["text", "json", "xml", "javascript"].iter().any(|known| kind.contains(known)) {
        return Err(format!("That isn't a page with text, but {kind}. Download it with a terminal command."));
    }
    let bytes = response.body_mut().with_config().limit(MAX_PAGE).read_to_vec().map_err(|_| "The page is too large, or stopped halfway.")?;
    Ok((kind, String::from_utf8_lossy(&bytes).into_owned()))
}

/// Title, address and first words of each result.
fn results(page: &str) -> Vec<(String, String, String)> {
    page.split("class=\"result__a\"")
        .skip(1)
        .filter_map(|part| {
            let link = part.split("href=\"").nth(1)?.split('"').next()?;
            // The site's own link, with the real one inside.
            let url = match link.split("uddg=").nth(1) {
                Some(inner) => unescaped(inner.split('&').next()?),
                None => link.to_string(),
            };
            let title = text_of(part.split_once('>')?.1.split("</a>").next()?);
            let about = part.split("class=\"result__snippet\"").nth(1).and_then(|rest| Some(text_of(rest.split_once('>')?.1.split("</a>").next()?))).unwrap_or_default();
            // Adverts point back at the search site.
            (url.starts_with("http") && !url.contains("duckduckgo.com/y.js")).then_some((title, url, about))
        })
        .take(10)
        .collect()
}

fn unescaped(text: &str) -> String {
    let (mut out, mut bytes) = (Vec::new(), text.bytes());
    while let Some(byte) = bytes.next() {
        let code = (byte == b'%').then(|| [bytes.next(), bytes.next()]).and_then(|pair| u8::from_str_radix(std::str::from_utf8(&[pair[0]?, pair[1]?]).ok()?, 16).ok());
        out.push(code.unwrap_or(byte));
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// What a person would read on the page, one line for each block.
fn text_of(html: &str) -> String {
    const HIDDEN: [&str; 5] = ["script", "style", "noscript", "svg", "head"];
    const INLINE: [&str; 12] = ["a", "b", "i", "em", "strong", "span", "code", "small", "sup", "sub", "u", "mark"];
    let mut out = String::new();
    let mut rest = html;
    while let Some(at) = rest.find('<') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        if let Some(after) = rest.strip_prefix("<!--") {
            rest = after.split_once("-->").map_or("", |(_, after)| after);
            continue;
        }
        let Some((tag, after)) = rest.split_once('>') else { break };
        let name: String = tag.trim_start_matches(['<', '/']).chars().take_while(char::is_ascii_alphanumeric).collect::<String>().to_ascii_lowercase();
        rest = after;
        if HIDDEN.contains(&name.as_str()) && !tag.starts_with("</") && !tag.ends_with('/') {
            // ASCII only changes case in place, so the position is right in both.
            let end = rest.to_ascii_lowercase().find(&format!("</{name}"));
            rest = end.map_or("", |end| &rest[end..]);
        } else if name == "td" || name == "th" {
            out.push(' ');
        } else if !INLINE.contains(&name.as_str()) {
            out.push('\n');
        }
    }
    if !rest.starts_with('<') {
        out.push_str(rest);
    }
    let named = [("&nbsp;", " "), ("&lt;", "<"), ("&gt;", ">"), ("&quot;", "\""), ("&#39;", "'"), ("&#x27;", "'"), ("&mdash;", "—"), ("&ndash;", "–"), ("&amp;", "&")];
    let out = named.iter().fold(out, |text, (code, letter)| text.replace(code, letter));
    out.lines().map(|line| line.split_whitespace().collect::<Vec<_>>().join(" ")).filter(|line| !line.is_empty()).collect::<Vec<_>>().join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_becomes_what_a_person_reads() {
        let page = "<html><head><title>T</title></head><body><!-- no --><h1>Tides &amp; moon</h1><script>if (a<b) x()</script><p>High at <b>14:20</b>,\n low later.</p><table><tr><td>Mon</td><td>3 m</td></tr></table>é</body>";
        assert_eq!(text_of(page), "Tides & moon\nHigh at 14:20,\nlow later.\nMon 3 m\né");
        assert_eq!(text_of("half <a href="), "half");
    }

    #[test]
    fn results_have_the_real_address() {
        let page = r#"<h2><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fa.example%2Fx%3Fy%3D1&amp;rut=9">The <b>ISS</b></a></h2><a class="result__snippet" href="/l">Where it <b>is</b>.</a>"#;
        assert_eq!(results(page), [("The ISS".to_string(), "https://a.example/x?y=1".to_string(), "Where it is.".to_string())]);
        assert!(results("<p>Are you a person?</p>").is_empty());
    }
}
