# Anova Oven (local) for Home Assistant

Home Assistant control for Anova Precision Ovens (APO v1) running **without the Anova cloud**, through
[anova-oven-rs](https://github.com/robdimsdale/anova-oven-rs) in local mode. That server already gives Home
Assistant the oven's entities over MQTT. This repo adds the layer on top:

- **An "Anova" sidebar panel** (at `/anova-oven`) with **multi-step recipes**. Steps can be preheat (optionally waiting for you),
  dry or sous vide (wet bulb), steam %, elements, fan, and end on a timer (h:mm, days allowed), a probe target,
  "when I move it on", or **a rest that ends when the oven or probe cools to a temperature**. Each oven card shows
  the live temperature → setpoint, probe → target and an h:mm:ss countdown, with Stop / Next step / Skip. Every cook
  is recorded and can be **saved as a recipe** afterwards. Ovens with a dashboard view also get a tab showing it.
- **A package per oven** (helpers, template sensors, scripts, automations):
  - the thermostat dial (Off / Heat / temperature) bridged to the server, kept in sync with the running cook;
  - cook time as **h:mm or "1d 4:00"**, so timer cooks can run past the server's 24 h box;
  - change the temperature, timer, mode (dry / sous vide), heating elements, steam and "at the end" mid-cook,
    and +15 / +30 min buttons;
  - **"Probe, then timer"** cooks, and **delayed start** ("in 90 min" or "at 16:30") that survives a restart;
  - phone notifications (hot, at temperature, waiting for you with a **Next step** button, done with **Stop**,
    lost contact, water tank empty, fault);
  - a fallback that moves a probe stage on if the oven doesn't, and the cool-down rest steps;
  - a logbook entry for each change it makes (started, temperature or timer changed, +15 min, rest over).
- **An oven page** (dashboard view): status, dial, dry / wet bulb / probe / humidity / boiler / evaporator,
  current cook, when this (or the last) cook started and got up to temperature, set up the next cook,
  start now / in / at, a red message when the oven refuses a change, descale, graphs.
- **`tools/anova-extra-sensors.py`**, run next to the server. It adds the dial (`climate.<id>`).

> **Status: early (0.1.3).** It's packaged from a setup that has run two ovens (240 V APO v1, firmware 2.1.16) for
> about a week. This exact packaging (the generated YAML, the integration's YAML config) hasn't been installed fresh
> anywhere yet. Not yet tried on a real cook: the +15 / +30 min buttons, and the probe-stage fallback (it isn't known
> whether the oven moves on by itself). A booked "Probe, then timer" start also sets the oven's Ends on to match.
> Please open an issue if something doesn't load or behave.

## Before you start

This is for people comfortable running a small Linux server and changing DNS on their network. Know this first:

- **This integration is only the Home Assistant side.** The oven talks to
  [anova-oven-rs](https://github.com/robdimsdale/anova-oven-rs), a separate server you run yourself, one per oven.
  HACS can't install that part; see [Setting up the server](#setting-up-the-server) below.
- **There are no ready-made server builds.** You build it from source with Rust (one command, but it needs a machine
  with about 4 GB of RAM while it builds).
- **The oven has to be redirected.** It connects to Anova's cloud by name; a DNS answer on your network sends it to
  your server instead. You need a router or DNS server that lets you do that.
- **Anova's phone app stops working with the oven** once it is redirected, and so do cloud-based integrations.
  Home Assistant becomes the way you control it. Undo the DNS change and power-cycle the oven to go back.
- anova-oven-rs is a personal project, written for its author's own oven. It isn't an Anova product, and neither
  is this.

## What you need

1. **anova-oven-rs in local mode, one server per oven**, with the oven redirected to it: see
   [Setting up the server](#setting-up-the-server). Build it from `main` as of 10 Dec 2026 or later
   (commit `ac31144`): that's where the mid-cook controls, descale and the boiler / evaporator sensors come from.
2. **MQTT** in Home Assistant, the same broker the servers publish to.
3. **Home Assistant 2025.10 or later** (the package uses `default_entity_id`).
4. For notifications with buttons, the **Home Assistant companion app**.

## Setting up the server

This is how the two ovens this was built on are set up: one small Debian LXC per oven on Proxmox (1 core, 256 MB).
Any always-on Linux machine on the same network will do. Rob's
[docs](https://github.com/robdimsdale/anova-oven-rs/tree/main/docs) have the details, especially
[oven-cloud-emulation.md](https://github.com/robdimsdale/anova-oven-rs/blob/main/docs/oven-cloud-emulation.md)
(redirecting the oven) and [home-assistant.md](https://github.com/robdimsdale/anova-oven-rs/blob/main/docs/home-assistant.md)
(every setting).

**1. Build it.** On a machine with Rust ([rustup](https://rustup.rs)) and git:

```sh
git clone https://github.com/robdimsdale/anova-oven-rs
cd anova-oven-rs
cargo build --release -p anova-oven-server
sudo install target/release/anova-oven-server /usr/local/bin/
```

Building needs about 4 GB of RAM; give a small container more while it builds, or build elsewhere and copy the
binary across (same CPU type).

**2. Its settings**, in `/etc/anova-oven.env` (readable by root only, it holds the MQTT password):

```sh
ANOVA_MODE=local
ANOVA_TIMEZONE=Australia/Adelaide          # yours
ANOVA_DATA_DIR=/var/lib/anova-oven
ANOVA_BIND=127.0.0.1:8080                  # the server's web UI / HTTP API; it has no login, so keep it local
ANOVA_DEVICE_BIND=0.0.0.0:443              # where the oven connects
ANOVA_MQTT_URL=mqtt://<home-assistant-ip>:1883
ANOVA_MQTT_USERNAME=<mqtt user>
ANOVA_MQTT_PASSWORD=<mqtt password>
# A second oven's server also needs its own:
# ANOVA_MQTT_CLIENT_ID=anova-outdoor-oven-server
# ANOVA_MQTT_TOPIC_PREFIX=anova/outdoor_oven
# ANOVA_MQTT_DEVICE_ID=anova_outdoor_oven
# ANOVA_MQTT_DEVICE_NAME=Anova Outdoor Oven
```

The server makes its own certificate for the oven's connection at start-up; there's nothing to set up for that.

**3. Run it as a service**, `/etc/systemd/system/anova-oven.service`:

```ini
[Unit]
Description=Local Anova oven server (anova-oven-rs)
After=network-online.target
Wants=network-online.target

[Service]
EnvironmentFile=/etc/anova-oven.env
ExecStart=/usr/local/bin/anova-oven-server
Restart=always
RestartSec=5
DynamicUser=yes
StateDirectory=anova-oven
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
NoNewPrivileges=yes

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl daemon-reload && sudo systemctl enable --now anova-oven
journalctl -u anova-oven -f
```

Give the server a fixed IP address (a DHCP reservation is fine).

**4. Redirect the oven.** Make `iot-prod.anovaculinary.io` resolve to the server's IP for the oven:

- simplest: a static DNS record (A record) on your router, if it has local DNS (MikroTik, OpenWrt, pfSense,
  Pi-hole, AdGuard Home and others do). This redirects *every* Anova device on the network;
- or only the oven: run dnsmasq next to the server, answering that one name and forwarding everything else, and
  give just the oven's DHCP lease that DNS server (DHCP option 6).

Then **power-cycle the oven** (it only looks the name up when it connects). Within a minute the log shows the
oven connecting, and the oven's entities appear in Home Assistant under the MQTT integration.

**5. Turn on the steam sensors.** The server adds boiler and evaporator temperature and power as diagnostic
entities, disabled by default; the oven page graphs them. In Settings → Devices & services → MQTT → the oven's
device, open the hidden diagnostic entities and enable those four.

**Going back to Anova's cloud:** remove the DNS record and power-cycle the oven.

## Install

**1. The extra sensors and the dial.** On each server, with mosquitto-clients installed:

```sh
python3 anova-extra-sensors.py /etc/anova-oven.env
```

It reads the server's own env file (broker, login, topic prefix, device id). Run it again after a broker reset,
or with `--remove` to delete the dial.

**2. The integration (panel and recipes).** In HACS, search for **Anova Oven (local)**, download it and restart
Home Assistant.

If it doesn't show up in the search, add it by hand: HACS → ⋮ → Custom repositories → this repo's URL, type
Integration. Or copy `custom_components/anova_oven_local` into `/config/custom_components/`.

**3. A package per oven.** Make each with Python 3 (standard library only):

```sh
python tools/make_package.py --id anova_oven --name Kitchen --topic anova/oven --notify notify.mobile_app_my_phone
python tools/make_package.py --id anova_outdoor_oven --name Outdoor --topic anova/outdoor_oven \
    --notify notify.mobile_app_my_phone --no-steam
```

- `--id` is the server's device id (`anova_oven` unless you set `ANOVA_MQTT_DEVICE_ID`).
- `--no-steam` is for an oven that must never steam: steam is forced to 0 and sous vide recipes are refused.

Copy `out/<id>.yaml` to `/config/packages/`. If you don't use packages yet, add this to `configuration.yaml`:

```yaml
homeassistant:
  packages: !include_dir_named packages
```

**4. Configure the panel** in `configuration.yaml` (make_package.py prints these lines):

```yaml
anova_oven_local:
  ovens:
    - id: anova_oven
      name: Kitchen
      topic: anova/oven
      view: ovens/anova_oven          # optional: <dashboard url_path>/<view path> as a panel tab
    - id: anova_outdoor_oven
      name: Outdoor
      topic: anova/outdoor_oven
      steam: false
```

Check the configuration, then restart.

**5. The oven page.** Make a dashboard (say url `ovens`). In its raw configuration editor, under `views:`, paste
`out/<id>.view.yaml` (indented as a list item). Set `view:` above to `ovens/<id>` to also see it in the panel.

## Using it

- **Panel → Recipes:** New recipe, add steps, Save. Run on either oven; a running cook asks before it's replaced.
  "Last cook → Save as a recipe…" turns what the oven just did into steps, with real times.
- **Oven page:** set up the next cook (temperature, ends on, cook time, probe, at the end, preheat), then Start now,
  start in N minutes, or start at a time. While cooking, change the temperature or timer, add time, or change
  the mode, heating elements, steam and "at the end"; those rows act on the oven straight away. The oven refuses
  sous vide (wet bulb) while steam is off, so turn steam up first. An oven made with `--no-steam` has no mode or
  steam controls on its page.
- **Dial:** Heat starts the next cook as set up; Off stops; turning it changes the running cook's temperature.
- **When the oven refuses a change**, a red message shows above "Set up the cook" (and on your phone). It clears
  after 5 minutes or when the cook stops.
- **Maintenance** (shown when the oven isn't cooking): "Descale required", and Descale, which opens the oven's
  descale screen. Put the tray on the bottom and descaler in the tank, then press Start on the oven itself; it
  can't be started or cancelled from Home Assistant.

## Upgrading from 0.1.1 or 0.1.2

- Rebuild the server from current `main` (see [What you need](#what-you-need)).
- **Before** restarting the upgraded server, run the new `anova-extra-sensors.py` once on each server. It deletes the
  sensors older versions added (boiler, evaporator, fan, vent and the rest), which the server now publishes itself.
  If you upgraded the server first and now have entities ending in `_2`: delete the old ones, then rename the `_2`
  ones to drop the suffix.
- Re-run `make_package.py`, copy the new `out/<id>.yaml` to `/config/packages/`, and replace the oven view with the
  new `out/<id>.view.yaml`. The HACS update only changes the panel, not the package or the page.

## Known limits

- Not tested on 120 V ovens or with °F.

## Credits and licence

Everything here works through [anova-oven-rs](https://github.com/robdimsdale/anova-oven-rs) by Rob Dimsdale-Zucker
and contributors; this repo only adds the Home Assistant side. Not affiliated with Anova.

MIT licence, see [LICENSE](LICENSE). The panel ships its own copy of [Lit](https://lit.dev) 3.3.3
(`frontend/lit-core.min.js`, BSD-3-Clause, see `frontend/lit-core.LICENSE.txt`), so it loads nothing from the internet.
