#!/usr/bin/env python3
"""Extra Home Assistant entities for an Anova oven on a local anova-oven-rs server.

Publishes retained MQTT discovery configs (attached to the server's own device) for:
- climate.<id>: a dial (Off/Heat, temperature). Its commands go to <topic>/ha/climate/*,
  which the package's "dial bridge" automation turns into server commands;
- fields of <topic>/state the server doesn't expose: boiler/evaporator temperature and power,
  top/bottom bulb, fan, steam mode, heating elements, vent, wet bulb dose failed.

Run it once beside the server (it needs mosquitto_pub), and again after a broker reset:
    python3 anova-extra-sensors.py /etc/anova-oven.env
It reads the server's own settings from that env file: ANOVA_MQTT_URL, ANOVA_MQTT_USERNAME,
ANOVA_MQTT_PASSWORD, ANOVA_MQTT_TOPIC_PREFIX, ANOVA_MQTT_DISCOVERY_PREFIX, ANOVA_MQTT_DEVICE_ID.
--remove publishes empty configs instead, which deletes the entities.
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
def s(key, name, field, unit=None, dc=None, icon=None, comp="sensor", tmpl=None, prec=None):
    c = {"name": name, "unique_id": f"{ID}_x_{key}", "default_entity_id": f"{comp}.{ID}_{key}",
         "has_entity_name": True, "device": DEV, "availability": AV, "availability_mode": "all",
         "state_topic": TP + "/state",
         "value_template": tmpl or "{{ value_json.get('%s') }}" % field}
    if comp == "sensor" and unit: c.update(unit_of_measurement=unit, state_class="measurement")
    if dc: c["device_class"] = dc
    if icon: c["icon"] = icon
    if prec is not None: c["suggested_display_precision"] = prec
    if comp == "binary_sensor": c.update(payload_on="True", payload_off="False")
    return comp, key, c
T = "temperature"
items = [
    s("boiler_temperature", "Boiler temperature", "boiler_celsius", "°C", T, prec=0),
    s("boiler_power", "Boiler power", "boiler_watts", "W", "power", prec=0),
    s("evaporator_temperature", "Evaporator temperature", "evaporator_celsius", "°C", T, prec=0),
    s("evaporator_power", "Evaporator power", "evaporator_watts", "W", "power", prec=0),
    s("top_temperature", "Top bulb temperature", "dry_top_temperature_c", "°C", T, prec=1),
    s("bottom_temperature", "Bottom bulb temperature", "dry_bottom_temperature_c", "°C", T, prec=1),
    s("fan_speed", "Fan speed", "fan_speed", "%", icon="mdi:fan", prec=0),
    s("steam_mode", "Steam mode", "steam_generator_mode", icon="mdi:kettle-steam"),
    s("elements", "Heating elements", None, icon="mdi:heating-coil",
      tmpl="{{ [('Top' if value_json.get('heating_element_top_on') else ''), ('Rear' if value_json.get('heating_element_rear_on') else ''), ('Bottom' if value_json.get('heating_element_bottom_on') else '')] | select | join(' + ') or 'Off' }}"),
    s("vent_open", "Vent", None, comp="binary_sensor", dc="opening",
      tmpl="{{ value_json.get('vent_open') }}"),
    s("wet_bulb_dose_failed", "Wet bulb dose failed", None, comp="binary_sensor", dc="problem",
      tmpl="{{ value_json.get('wet_bulb_dose_failed') }}"),
]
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
for comp, key, cfg in items:
    topic = f"{DISC}/{comp}/{ID}_x/{key}/config"
    cmd = ["mosquitto_pub", *BROKER, "-r", "-t", topic]
    subprocess.run(cmd + (["-n"] if REMOVE else ["-m", json.dumps(cfg)]), check=True)
    print("removed" if REMOVE else "published", comp, key)
