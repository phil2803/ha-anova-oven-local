#!/usr/bin/env python3
"""The oven dial for Home Assistant, for an Anova oven on a local anova-oven-rs server.

Publishes a retained MQTT discovery config (attached to the server's own device) for
climate.<id>: a dial (Off/Heat, temperature). Its commands go to <topic>/ha/climate/*,
which the package's "dial bridge" automation turns into server commands.

Older versions of this script also added boiler/evaporator, top/bottom bulb, fan, steam mode,
elements, vent and wet-bulb-dose-failed sensors. anova-oven-rs publishes those itself now
(since main of 10 Dec 2026), so every run deletes the old copies to avoid duplicate entities.

Run it once beside the server (it needs mosquitto_pub), and again after a broker reset:
    python3 anova-extra-sensors.py /etc/anova-oven.env
It reads the server's own settings from that env file: ANOVA_MQTT_URL, ANOVA_MQTT_USERNAME,
ANOVA_MQTT_PASSWORD, ANOVA_MQTT_TOPIC_PREFIX, ANOVA_MQTT_DISCOVERY_PREFIX, ANOVA_MQTT_DEVICE_ID.
--remove publishes an empty config instead, which deletes the dial.
"""
import json, subprocess, sys
from urllib.parse import urlparse

args = [a for a in sys.argv[1:] if not a.startswith("--")]
REMOVE = "--remove" in sys.argv
env = {}
for line in open(args[0] if args else "/etc/anova-oven.env"):
    line = line.strip()
    if line and not line.startswith("#") and "=" in line:
        k, v = line.split("=", 1)
        env[k.strip()] = v.strip().strip('"').strip("'")
ID = env.get("ANOVA_MQTT_DEVICE_ID") or "anova_oven"
TP = env.get("ANOVA_MQTT_TOPIC_PREFIX") or "anova/oven"
DISC = env.get("ANOVA_MQTT_DISCOVERY_PREFIX") or "homeassistant"
url = urlparse(env["ANOVA_MQTT_URL"])
BROKER = ["-h", url.hostname, "-p", str(url.port or 1883)]
if env.get("ANOVA_MQTT_USERNAME"):
    BROKER += ["-u", env["ANOVA_MQTT_USERNAME"], "-P", env.get("ANOVA_MQTT_PASSWORD", "")]
DEV = {"identifiers": [ID]}
AV = [{"topic": TP + "/availability"},
      {"topic": TP + "/state", "value_template": "{{ 'online' if value_json.connected else 'offline' }}"}]
# Sensors older versions published; the server has its own now. Deleted on every run.
OLD = [("sensor", k) for k in ("boiler_temperature", "boiler_power", "evaporator_temperature",
                              "evaporator_power", "top_temperature", "bottom_temperature",
                              "fan_speed", "steam_mode", "elements")]
OLD += [("binary_sensor", "vent_open"), ("binary_sensor", "wet_bulb_dose_failed")]
items = []
# Dial for the dashboard thermostat card. Mode/temperature commands go to bridge topics
# (<topic>/ha/climate/*) that the package's dial bridge automation routes to
# cmd/start_manual, cmd/stop, cmd/temperature and cmd/manual/temperature.
items.append(("climate", "dial", {
    "name": "Oven", "unique_id": f"{ID}_x_dial", "default_entity_id": f"climate.{ID}",
    "has_entity_name": True, "device": DEV, "availability": AV, "availability_mode": "all",
    "modes": ["off", "heat"], "min_temp": 25, "max_temp": 250, "temp_step": 0.5,
    "temperature_unit": "C", "precision": 0.1,
    "current_temperature_topic": TP + "/state",
    # In sous vide (wet bulb) mode the oven shows and controls the wet bulb, so the dial follows it
    "current_temperature_template": "{{ value_json.get('wet_bulb_temperature_c') if value_json.get('temperature_bulbs_mode') == 'wet' else value_json.get('temperature_c') }}",
    "mode_state_topic": TP + "/state",
    "mode_state_template": "{{ 'heat' if value_json.get('mode') == 'cook' else 'off' }}",
    "temperature_state_topic": TP + "/manual",
    "temperature_state_template": "{{ value_json.get('temperature_c') }}",
    "mode_command_topic": TP + "/ha/climate/mode",
    "temperature_command_topic": TP + "/ha/climate/temperature"}))
def pub(comp, key, cfg=None):
    cmd = ["mosquitto_pub", *BROKER, "-r", "-t", f"{DISC}/{comp}/{ID}_x/{key}/config"]
    subprocess.run(cmd + (["-m", json.dumps(cfg)] if cfg else ["-n"]), check=True)
for comp, key in OLD:
    pub(comp, key)
print("cleared the old extra sensors (the server publishes its own now)")
for comp, key, cfg in items:
    pub(comp, key, None if REMOVE else cfg)
    print("removed" if REMOVE else "published", comp, key)
