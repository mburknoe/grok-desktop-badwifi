//! The loopback transport for the MCP server (Streamable HTTP, standard library
//! only), and the stdio shim that relays to it for agents with neither
//! MCP-over-ACP nor HTTP.
//!
//! It listens on 127.0.0.1 on a random port. Every request needs the bearer
//! token of one agent process, which is how the hub knows the caller.

use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::sync::{Arc, Mutex, Weak};
use std::thread;
use std::time::Duration;

use super::{mcp, Hub};

pub const TOKEN_ENV: &str = "GROK_DESKTOP_MCP_TOKEN";
const MAX_HEAD: usize = 16 * 1024;
/// A 32 KB message can grow several times over as JSON.
const MAX_BODY: usize = 256 * 1024;
const MAX_CONNECTIONS: usize = 64;
const READ_TIMEOUT: Duration = Duration::from_secs(10);
/// Keeps clients from giving up on a long tool call.
const KEEPALIVE: Duration = Duration::from_secs(15);

/// 32 random bytes from the operating system, as hex.
pub fn token() -> std::io::Result<String> {
    let mut bytes = [0u8; 32];
    #[cfg(unix)]
    std::fs::File::open("/dev/urandom")?.read_exact(&mut bytes)?;
    #[cfg(windows)]
    {
        use windows::Win32::Security::Cryptography::{BCryptGenRandom, BCRYPT_USE_SYSTEM_PREFERRED_RNG};
        unsafe { BCryptGenRandom(None, &mut bytes, BCRYPT_USE_SYSTEM_PREFERRED_RNG) }
            .ok()
            .map_err(|e| std::io::Error::other(e.to_string()))?;
    }
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// Start listening. Returns the port.
pub fn serve(hub: Weak<Hub>) -> std::io::Result<u16> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let port = listener.local_addr()?.port();
    let open = Arc::new(AtomicUsize::new(0));
    thread::Builder::new().name("hub-mcp".into()).spawn(move || {
        for stream in listener.incoming().flatten() {
            let Some(hub) = hub.upgrade() else { return };
            if open.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
                open.fetch_sub(1, Ordering::SeqCst);
                continue;
            }
            let open = open.clone();
            thread::spawn(move || {
                let _ = answer(&hub, port, stream);
                open.fetch_sub(1, Ordering::SeqCst);
            });
        }
    })?;
    Ok(port)
}

struct Head {
    first: String,
    headers: Vec<(String, String)>,
}

impl Head {
    fn get(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str())
    }
}

fn read_head(reader: &mut impl BufRead) -> std::io::Result<Head> {
    let mut limited = reader.take(MAX_HEAD as u64);
    let mut next = || -> std::io::Result<String> {
        let mut line = String::new();
        if limited.read_line(&mut line)? == 0 || !line.ends_with('\n') {
            return Err(std::io::ErrorKind::UnexpectedEof.into());
        }
        Ok(line.trim_end_matches(['\r', '\n']).to_string())
    };
    let first = next()?;
    let mut headers = Vec::new();
    loop {
        let line = next()?;
        if line.is_empty() {
            return Ok(Head { first, headers });
        }
        if let Some((name, value)) = line.split_once(':') {
            headers.push((name.trim().to_ascii_lowercase(), value.trim().to_string()));
        }
    }
}

fn respond(stream: &mut TcpStream, status: &str, body: &str) -> std::io::Result<()> {
    let kind = if body.is_empty() { "" } else { "Content-Type: application/json\r\n" };
    write!(stream, "HTTP/1.1 {status}\r\n{kind}Content-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
}

/// Equal without saying where two strings first differ.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn answer(hub: &Arc<Hub>, port: u16, mut stream: TcpStream) -> std::io::Result<()> {
    stream.set_read_timeout(Some(READ_TIMEOUT))?;
    let mut reader = BufReader::new(stream.try_clone()?);
    let head = read_head(&mut reader)?;
    let mut first = head.first.split(' ');
    let (method, path) = (first.next().unwrap_or(""), first.next().unwrap_or(""));
    let length: usize = head.get("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
    if length > MAX_BODY {
        return respond(&mut stream, "413 Content Too Large", "");
    }
    // Read before refusing, so the answer is not lost to a connection reset.
    let mut body = vec![0; length];
    reader.read_exact(&mut body)?;
    // A web page names its origin, and a rebound DNS name shows in Host.
    if head.get("origin").is_some() || head.get("host") != Some(format!("127.0.0.1:{port}").as_str()) {
        return respond(&mut stream, "403 Forbidden", "");
    }
    let bearer = head.get("authorization").and_then(|v| v.strip_prefix("Bearer "));
    let caller = match (path.strip_prefix("/mcp/"), bearer) {
        (Some(session), Some(bearer)) => hub.http_caller(session, |token| same(token, bearer)).then_some(session),
        _ => None,
    };
    let Some(caller) = caller.map(str::to_string) else {
        return respond(&mut stream, "401 Unauthorized", "");
    };
    if method != "POST" {
        return respond(&mut stream, "405 Method Not Allowed", "");
    }
    let Ok(request) = serde_json::from_slice::<Value>(&body) else {
        return respond(&mut stream, "400 Bad Request", "");
    };
    // Notifications and answers need no reply.
    let (Some(id), Some(rpc)) = (request.get("id").cloned(), request["method"].as_str().map(str::to_string)) else {
        return respond(&mut stream, "202 Accepted", "");
    };
    let hub = hub.clone();
    let params = request["params"].clone();
    let slow = rpc == "tools/call" && head.get("accept").is_some_and(|a| a.contains("text/event-stream"));
    let work = move || match mcp::handle(&hub, &caller, &rpc, &params) {
        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        Err((code, message)) => json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } }),
    };
    if !slow {
        return respond(&mut stream, "200 OK", &work().to_string());
    }
    stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n")?;
    let (done, result) = channel();
    thread::spawn(move || done.send(work()));
    loop {
        match result.recv_timeout(KEEPALIVE) {
            Ok(value) => return write!(stream, "event: message\ndata: {value}\n\n"),
            Err(RecvTimeoutError::Timeout) => stream.write_all(b": waiting\n\n")?,
            Err(RecvTimeoutError::Disconnected) => return Ok(()),
        }
    }
}

/// One MCP message to the hub. Returns the reply lines.
fn post(address: &str, path: &str, token: &str, body: &str) -> std::io::Result<Vec<String>> {
    let mut stream = TcpStream::connect(address)?;
    write!(
        stream,
        "POST {path} HTTP/1.1\r\nHost: {address}\r\nAuthorization: Bearer {token}\r\n\
         Content-Type: application/json\r\nAccept: application/json, text/event-stream\r\n\
         Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )?;
    let mut reader = BufReader::new(stream);
    let head = read_head(&mut reader)?;
    if !head.first.contains(" 200 ") {
        return if head.first.contains(" 202 ") { Ok(Vec::new()) } else { Err(std::io::Error::other(head.first)) };
    }
    // Windows can report the peer's close as a reset instead of end of file,
    // even after the whole reply arrived.
    let mut bytes = Vec::new();
    if let Err(err) = reader.read_to_end(&mut bytes) {
        use std::io::ErrorKind::{ConnectionAborted, ConnectionReset};
        let reset = matches!(err.kind(), ConnectionReset | ConnectionAborted);
        let complete = match head.get("content-length").and_then(|v| v.parse::<usize>().ok()) {
            Some(len) => bytes.len() >= len,
            None => !bytes.is_empty(),
        };
        if !(reset && complete) {
            return Err(err);
        }
    }
    let rest = String::from_utf8(bytes).map_err(|err| std::io::Error::new(std::io::ErrorKind::InvalidData, err))?;
    Ok(if head.get("content-type") == Some("text/event-stream") {
        rest.lines().filter_map(|line| line.strip_prefix("data: ")).map(str::to_string).collect()
    } else {
        vec![rest]
    })
}

/// `grok-desktop --mcp-shim 127.0.0.1:PORT/mcp/SESSION`: newline-delimited MCP
/// on stdio, relayed to the running app. The token comes from the environment,
/// so it does not show in the process list.
pub fn shim(target: &str, token: &str, input: impl BufRead, output: impl Write + Send + 'static) -> Result<(), String> {
    let slash = target.find('/').ok_or("bad endpoint")?;
    let (address, path) = target.split_at(slash);
    if !address.starts_with("127.0.0.1:") {
        return Err("only the local app can be reached".into());
    }
    let output = Arc::new(Mutex::new(output));
    let mut running = Vec::new();
    for line in input.lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let (address, path, token, output) = (address.to_string(), path.to_string(), token.to_string(), output.clone());
        // A long tool call must not hold up a ping.
        running.push(thread::spawn(move || {
            let replies = post(&address, &path, &token, &line).unwrap_or_else(|_| {
                let id = serde_json::from_str::<Value>(&line).ok().and_then(|v| v.get("id").cloned());
                id.map(|id| {
                    let error = json!({ "code": -32603, "message": "Grok Desktop did not answer" });
                    vec![json!({ "jsonrpc": "2.0", "id": id, "error": error }).to_string()]
                })
                .unwrap_or_default()
            });
            let mut output = output.lock().unwrap_or_else(|p| p.into_inner());
            for reply in replies {
                let _ = writeln!(output, "{reply}").and_then(|_| output.flush());
            }
        }));
        running.retain(|handle| !handle.is_finished());
    }
    for handle in running {
        let _ = handle.join();
    }
    Ok(())
}
