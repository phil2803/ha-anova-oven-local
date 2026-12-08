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
  - change the temperature or timer mid-cook, and +15 / +30 min buttons;
  - **"Probe, then timer"** cooks, and **delayed start** ("in 90 min" or "at 16:30") that survives a restart;
  - phone notifications (hot, at temperature, waiting for you with a **Next step** button, done with **Stop**,
    lost contact, water tank empty, fault);
  - a fallback that moves a probe stage on if the oven doesn't, and the cool-down rest steps.
- **An oven page** (dashboard view): status, dial, dry / wet bulb / probe / humidity / boiler / evaporator,
  current cook, set up the next cook, start now / in / at, graphs.
- **`tools/anova-extra-sensors.py`**, run next to the server. It adds the dial (`climate.<id>`) and the fields the
  server doesn't expose: boiler and evaporator temperature and power, top/bottom bulb, fan, steam mode,
  elements, vent.

> **Status: early (0.1.1).** It's packaged from a setup that has run two ovens (240 V APO v1, firmware 2.1.16) for
> about a week. This exact packaging (the generated YAML, the integration's YAML config) hasn't been installed fresh
> anywhere yet. Not yet tried on a real cook: the +15 / +30 min buttons, and the probe-stage fallback (it isn't known
> whether the oven moves on by itself). A booked "Probe, then timer" start also sets the oven's Ends on to match.
> Please open an issue if something doesn't load or behave.

## What you need

1. **anova-oven-rs in local mode, one server per oven.** Follow its README and
   [docs/oven-cloud-emulation.md](https://github.com/robdimsdale/anova-oven-rs/blob/main/docs/oven-cloud-emulation.md):
   the server answers for `iot-prod.anovaculinary.io`, and the oven is pointed at it through DNS. A small LXC or VM
   per server is plenty.
   - Only the oven should get the redirected DNS. One way: run dnsmasq next to the server, answering
     `iot-prod.anovaculinary.io` with the server's IP and forwarding everything else. Then give **just the oven's
     DHCP lease** that dnsmasq as its DNS server (DHCP option 6), and power-cycle the oven. A router-wide DNS record
     would also take any other Anova device off the cloud.
   - **Two ovens:** each server needs its own `ANOVA_MQTT_CLIENT_ID`, `ANOVA_MQTT_TOPIC_PREFIX` and
     `ANOVA_MQTT_DEVICE_ID`. Device ids come from
     [anova-oven-rs PR #100](https://github.com/robdimsdale/anova-oven-rs/pull/100). Until that is merged, a second
     oven needs that patch built in.
2. **MQTT** in Home Assistant, the same broker the servers publish to.
3. **Home Assistant 2025.10 or later** (the package uses `default_entity_id`).
4. For notifications with buttons, the **Home Assistant companion app**.

## Install

**1. The extra sensors and the dial.** On each server, with mosquitto-clients installed:

```sh
python3 anova-extra-sensors.py /etc/anova-oven.env
```

It reads the server's own env file (broker, login, topic prefix, device id). Run it again after a broker reset,
or with `--remove` to delete those entities.

**2. The integration (panel and recipes).** In HACS: ⋮ → Custom repositories → this repo's URL, type Integration.
Install "Anova Oven (local)" and restart. Or copy `custom_components/anova_oven_local` into `/config/custom_components/`.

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
  start in N minutes, or start at a time. While cooking, change the temperature or timer or add time.
- **Dial:** Heat starts the next cook as set up; Off stops; turning it changes the running cook's temperature.

## Known limits

- The server can't change mode (dry/wet bulb), elements or steam mid-cook. The page shows those read-only while cooking.
- Humidity reads 0 % in steam-percentage mode: the oven only reports relative humidity in sous vide mode or idle.
- Setpoints are whole °C.
- Not tested on 120 V ovens or with °F.

## Credits and licence

Everything here works through [anova-oven-rs](https://github.com/robdimsdale/anova-oven-rs) by Rob Dimsdale-Zucker
and contributors; this repo only adds the Home Assistant side. Not affiliated with Anova.

MIT licence, see [LICENSE](LICENSE). The panel ships its own copy of [Lit](https://lit.dev) 3.3.3
(`frontend/lit-core.min.js`, BSD-3-Clause, see `frontend/lit-core.LICENSE.txt`), so it loads nothing from the internet.
