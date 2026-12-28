use std::net::{IpAddr, Ipv4Addr, UdpSocket};

fn usable(ip: Ipv4Addr) -> bool {
    !ip.is_loopback() && !ip.is_unspecified() && !ip.is_link_local()
}

fn score(name: &str, ip: Ipv4Addr) -> u8 {
    let n = name.to_lowercase();
    let virt = ["docker", "br-", "veth", "virbr", "vmnet", "vethernet", "vbox", "tun", "tap", "rmnet"];
    if virt.iter().any(|v| n.contains(v)) {
        return 3;
    }
    match (ip.is_private(), ip.octets()[0]) {
        (true, 192) => 0,
        (true, _) => 1,
        _ => 2,
    }
}

/// IP LAN/Hotspot aktif, kandidat terbaik di urutan pertama. Tidak pernah berisi loopback.
pub fn local_ips() -> Vec<String> {
    let mut found: Vec<(u8, Ipv4Addr)> = Vec::new();
    if let Ok(list) = local_ip_address::list_afinet_netifas() {
        for (name, ip) in list {
            if let IpAddr::V4(v4) = ip {
                if usable(v4) {
                    found.push((score(&name, v4), v4));
                }
            }
        }
    }
    // Cadangan bila enumerasi antarmuka dibatasi OS (Android). `connect` UDP hanya
    // memilih rute keluar; tidak ada paket yang dikirim.
    for probe in ["192.168.43.255:9", "192.168.1.255:9", "10.255.255.255:9", "8.8.8.8:9"] {
        let ip = UdpSocket::bind("0.0.0.0:0").and_then(|s| {
            let _ = s.set_broadcast(true);
            s.connect(probe)?;
            s.local_addr()
        });
        if let Ok(IpAddr::V4(v4)) = ip.map(|a| a.ip()) {
            if usable(v4) && !found.iter().any(|(_, f)| *f == v4) {
                found.push((score("", v4), v4));
            }
        }
    }
    found.sort();
    let mut out: Vec<String> = found.into_iter().map(|(_, ip)| ip.to_string()).collect();
    out.dedup();
    out
}
