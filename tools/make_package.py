#!/usr/bin/env python3
"""Make the Home Assistant package and dashboard view for one Anova oven.

    python tools/make_package.py --id anova_oven --name Kitchen --topic anova/oven \\
        --notify notify.mobile_app_my_phone

writes  out/<id>.yaml       -> copy to /config/packages/
        out/<id>.view.yaml  -> paste into a dashboard (raw configuration editor) as a view
and prints the anova_oven_local: lines for configuration.yaml. Run it once per oven.
Standard library only.
"""
import argparse
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--id", default="anova_oven",
                   help="the server's ANOVA_MQTT_DEVICE_ID (default anova_oven)")
    p.add_argument("--name", default="Kitchen", help='short oven name, e.g. "Kitchen" (default)')
    p.add_argument("--topic", help="the server's ANOVA_MQTT_TOPIC_PREFIX (default: from the id, anova_oven -> anova/oven)")
    p.add_argument("--notify", default="notify.notify",
                   help="notify action for cook notifications, e.g. notify.mobile_app_my_phone (default notify.notify)")
    p.add_argument("--no-steam", action="store_true",
                   help="this oven must never steam or sous vide (steam forced to 0, wet-bulb recipes refused)")
    p.add_argument("--out", default=os.path.join(ROOT, "out"), help="output folder (default ./out)")
    a = p.parse_args()

    if not re.fullmatch(r"[a-z0-9_]+", a.id) or a.id.startswith("_") or a.id.endswith("_"):
        sys.exit("--id must be lowercase letters, digits and _ (the server's device id)")
    if not re.fullmatch(r"notify\.[a-z0-9_]+", a.notify):
        sys.exit("--notify must look like notify.mobile_app_my_phone")
    topic = a.topic or a.id.replace("_", "/", 1)
    if not re.fullmatch(r"[^#+\s]+", topic) or topic.endswith("/"):
        sys.exit("--topic must be an MQTT topic prefix like anova/oven")
    name = a.name.strip().replace('"', "'")

    tokens = {
        "__ID__": a.id,
        "__NAME__": name,
        "__TOPIC__": topic,
        "__NOTIFY__": a.notify,
        "__STEAM__": "false" if a.no_steam else "true",
    }

    def fill(path: str) -> str:
        text = open(path, encoding="utf-8").read()
        # Lines between "#STEAM-ONLY{" and "#}STEAM-ONLY" (mode and steam controls) are left
        # out for a --no-steam oven; for other ovens only the marker lines go.
        if a.no_steam:
            text = re.sub(r"^[ \t]*#STEAM-ONLY\{\n.*?^[ \t]*#\}STEAM-ONLY\n", "", text, flags=re.S | re.M)
        text = re.sub(r"^[ \t]*#(STEAM-ONLY\{|\}STEAM-ONLY)\n", "", text, flags=re.M)
        if "STEAM-ONLY" in text:
            sys.exit(f"{path}: unmatched STEAM-ONLY marker")
        for k, v in tokens.items():
            text = text.replace(k, v)
        left = re.findall(r"__[A-Z]+__", text)
        if left:
            sys.exit(f"{path}: unknown tokens {sorted(set(left))}")
        return text

    os.makedirs(a.out, exist_ok=True)
    pkg = os.path.join(a.out, f"{a.id}.yaml")
    view = os.path.join(a.out, f"{a.id}.view.yaml")
    with open(pkg, "w", encoding="utf-8", newline="\n") as f:
        f.write(fill(os.path.join(ROOT, "package", "anova_oven.template.yaml")))
    with open(view, "w", encoding="utf-8", newline="\n") as f:
        f.write(fill(os.path.join(ROOT, "dashboard", "anova_oven.view.template.yaml")))

    print(f"wrote {pkg}\nwrote {view}\n")
    print("configuration.yaml (one entry per oven under ovens:):\n")
    print("anova_oven_local:\n  ovens:")
    print(f"    - id: {a.id}\n      name: {name}\n      topic: {topic}")
    if a.no_steam:
        print("      steam: false")
    print(f"      # view: <dashboard url_path>/{a.id}   # optional: show the oven page as a panel tab")
    return 0


if __name__ == "__main__":
    sys.exit(main())
