//! Internet access for plugins (`swoop.fetch`). Requests go through here instead of the
//! webview, so any API works (no CORS) and the permission is checked where a plugin can't
//! reach: `network` opens public addresses only, `local-network` this PC and its network.

use std::collections::BTreeMap;
use std::net::IpAddr;
use std::path::Path;
use std::time::Duration;

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use ureq::http;
// ureq marks this module as able to change in a minor release; Cargo.lock pins it.
use ureq::unversioned::resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver};
use ureq::unversioned::transport::{DefaultConnector, NextTimeout};

use crate::plugins;

const MAX_RESPONSE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_REQUEST_BYTES: usize = 1024 * 1024;

#[derive(Deserialize)]
pub struct Request {
    url: String,
    #[serde(default)]
    method: Option<String>,
    #[serde(default)]
    headers: BTreeMap<String, String>,
    #[serde(default)]
    body: Option<String>,
}

#[derive(Serialize)]
pub struct Response {
    status: u16,
    headers: BTreeMap<String, String>,
    /// Base64, so images and other binary answers survive.
    body: String,
}

/// Keeps only the addresses the plugin may reach. It runs on every connection, redirects
/// included, so a public name that points at a private address is refused too.
#[derive(Debug)]
struct Allowed {
    public: bool,
    local: bool,
}

impl Resolver for Allowed {
    fn resolve(&self, uri: &http::Uri, config: &ureq::config::Config, timeout: NextTimeout) -> Result<ResolvedSocketAddrs, ureq::Error> {
        let found = DefaultResolver::default().resolve(uri, config, timeout)?;
        let mut kept = self.empty();
        for address in found.iter().filter(|a| if is_local(a.ip()) { self.local } else { self.public }) {
            kept.push(*address);
        }
        if kept.is_empty() {
            return Err(ureq::Error::HostNotFound);
        }
        Ok(kept)
    }
}

/// This PC, its network, or anything else that isn't a public internet address.
fn is_local(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            let [a, b, ..] = ip.octets();
            ip.is_loopback() || ip.is_private() || ip.is_link_local() || ip.is_multicast() || a == 0 || a >= 240 || (a == 100 && (64..128).contains(&b))
        }
        IpAddr::V6(ip) => match ip.to_ipv4() {
            Some(v4) => is_local(IpAddr::V4(v4)),
            // Global unicast is 2000::/3; 64:ff9b::/96 and 2002::/16 can wrap a private IPv4.
            None => ip.segments()[0] & 0xe000 != 0x2000 || ip.segments()[0] == 0x2002,
        },
    }
}

pub fn fetch(data_dir: &Path, id: &str, request: Request) -> Result<Response, String> {
    let plugin = plugins::list(data_dir).into_iter().find(|p| p.manifest.id == id && p.enabled && p.runnable).ok_or("That plugin isn't running.")?;
    let has = |permission: &str| plugin.manifest.permissions.iter().any(|p| p == permission);
    let allowed = Allowed { public: has("network"), local: has("local-network") };
    if !allowed.public && !allowed.local {
        return Err("This plugin has no \"network\" permission.".into());
    }
    if request.body.as_ref().is_some_and(|body| body.len() > MAX_REQUEST_BYTES) {
        return Err("The request is too large.".into());
    }
    let config = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(12)))
        .http_status_as_error(false)
        .user_agent("Swoop")
        // A proxy would look the address up itself, past the check above.
        .proxy(None)
        .build();
    let hint = if allowed.local { "" } else { " Addresses on this PC or its network need the \"local-network\" permission." };
    let agent = ureq::Agent::with_parts(config, DefaultConnector::default(), allowed);
    let mut builder = http::Request::builder().method(request.method.as_deref().unwrap_or("GET").to_ascii_uppercase().as_str()).uri(&request.url);
    for (name, value) in &request.headers {
        builder = builder.header(name, value);
    }
    let invalid = |e: http::Error| format!("The request isn't valid: {e}.");
    let mut response = match request.body {
        Some(body) => agent.run(builder.body(body).map_err(invalid)?),
        None => agent.run(builder.body(()).map_err(invalid)?),
    }
    .map_err(|e| match e {
        ureq::Error::HostNotFound => format!("Couldn't reach that address.{hint}"),
        other => format!("The request failed: {other}."),
    })?;
    let headers = response.headers().iter().filter_map(|(n, v)| Some((n.to_string(), v.to_str().ok()?.to_string()))).collect();
    let body = response.body_mut().with_config().limit(MAX_RESPONSE_BYTES).read_to_vec().map_err(|e| format!("The answer couldn't be read: {e}."))?;
    Ok(Response { status: response.status().as_u16(), headers, body: base64::engine::general_purpose::STANDARD.encode(body) })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    #[test]
    fn knows_local_from_public_addresses() {
        for ip in ["127.0.0.1", "10.1.2.3", "192.168.0.10", "172.16.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fe80::1", "fd00::1", "::ffff:192.168.0.1", "2002:c0a8:1::"] {
            assert!(is_local(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["1.1.1.1", "140.82.121.4", "2606:4700::1111"] {
            assert!(!is_local(ip.parse().unwrap()), "{ip}");
        }
    }

    #[test]
    fn a_plugin_reaches_only_what_its_permissions_allow() {
        let data = std::env::temp_dir().join(format!("swoop-net-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);
        for (id, permissions) in [("none", "[]"), ("web", r#"["network"]"#), ("home", r#"["local-network"]"#)] {
            let manifest = serde_json::from_str(&format!(
                r#"{{"id":"{id}","name":"X","version":"1.0.0","apiVersion":1,"main":"main.js","permissions":{permissions}}}"#
            ))
            .unwrap();
            plugins::install_files(&data, &manifest, &BTreeMap::from([("main.js".into(), String::new())]), false).unwrap();
        }
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = server.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let (mut socket, _) = server.accept().unwrap();
            let _ = socket.read(&mut [0; 2048]);
            let _ = socket.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 2\r\nConnection: close\r\n\r\nhi");
        });
        let ask = |id: &str| fetch(&data, id, serde_json::from_str(&format!(r#"{{"url":"http://127.0.0.1:{port}/"}}"#)).unwrap());
        assert!(ask("none").err().unwrap().contains("permission"));
        assert!(ask("web").err().unwrap().contains("local-network"));
        let answer = ask("home").unwrap_or_else(|e| panic!("{e}"));
        assert_eq!((answer.status, answer.body.as_str()), (404, "aGk="));
        let _ = std::fs::remove_dir_all(&data);
    }
}
