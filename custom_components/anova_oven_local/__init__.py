"""Anova ovens on a local anova-oven-rs server: sidebar panel and multi-step recipes.

Configured in YAML:

    anova_oven_local:
      ovens:
        - id: anova_oven            # the server's device id (ANOVA_MQTT_DEVICE_ID)
          name: Kitchen
          topic: anova/oven         # the server's ANOVA_MQTT_TOPIC_PREFIX
          steam: true               # false: no sous vide / steam on this oven
          view: ovens/anova_oven    # optional: <dashboard url_path>/<view path> as a panel tab

The panel runs recipes through script.<id>_run_stages, which the package made by
tools/make_package.py provides.
"""
from __future__ import annotations

import logging
import os

import voluptuous as vol

from homeassistant.components.http import StaticPathConfig
from homeassistant.components.panel_custom import async_register_panel
from homeassistant.core import HomeAssistant, ServiceCall, SupportsResponse
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.storage import Store
from homeassistant.helpers.typing import ConfigType

_LOGGER = logging.getLogger(__name__)

DOMAIN = "anova_oven_local"
VERSION = "0.1.2"
STORAGE_KEY = f"{DOMAIN}.recipes"
STORAGE_VERSION = 1
URL_BASE = "/anova_oven_local"

OVEN_SCHEMA = vol.Schema(
    {
        vol.Required("id"): cv.slug,
        vol.Optional("name"): cv.string,
        vol.Optional("topic"): cv.string,
        vol.Optional("steam", default=True): cv.boolean,
        vol.Optional("view"): cv.string,
    }
)

CONFIG_SCHEMA = vol.Schema(
    {
        DOMAIN: vol.Schema(
            {
                vol.Required("ovens"): vol.All(cv.ensure_list, [OVEN_SCHEMA], vol.Length(min=1)),
                vol.Optional("sidebar_title", default="Anova"): cv.string,
                vol.Optional("sidebar_icon", default="mdi:stove"): cv.icon,
            }
        )
    },
    extra=vol.ALLOW_EXTRA,
)

STAGES = vol.All(cv.ensure_list, [dict])
SAVE_SCHEMA = vol.Schema(
    {
        vol.Required("name"): vol.All(cv.string, vol.Length(min=1)),
        vol.Required("stages"): STAGES,
        vol.Optional("old_name"): cv.string,
    }
)
DELETE_SCHEMA = vol.Schema({vol.Required("name"): cv.string})


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    conf = config.get(DOMAIN)
    if conf is None:
        return True

    ovens = []
    for o in conf["ovens"]:
        ovens.append(
            {
                "id": o["id"],
                "name": o.get("name") or o["id"].replace("_", " ").title(),
                "topic": o.get("topic") or o["id"].replace("_", "/", 1),
                "steam": o["steam"],
                "view": o.get("view"),
            }
        )

    store: Store = Store(hass, STORAGE_VERSION, STORAGE_KEY)
    recipes: list[dict] = (await store.async_load()) or []

    async def save_recipe(call: ServiceCall) -> None:
        name = call.data["name"].strip()
        old = (call.data.get("old_name") or "").strip()
        if old and old != name:
            recipes[:] = [r for r in recipes if r["name"] != old]
        found = next((r for r in recipes if r["name"] == name), None)
        if found:
            found["stages"] = call.data["stages"]
        else:
            recipes.append({"name": name, "stages": call.data["stages"]})
        await store.async_save(recipes)

    async def delete_recipe(call: ServiceCall) -> None:
        recipes[:] = [r for r in recipes if r["name"] != call.data["name"]]
        await store.async_save(recipes)

    async def list_recipes(call: ServiceCall) -> dict:
        return {"recipes": recipes}

    hass.services.async_register(DOMAIN, "save_recipe", save_recipe, SAVE_SCHEMA)
    hass.services.async_register(DOMAIN, "delete_recipe", delete_recipe, DELETE_SCHEMA)
    hass.services.async_register(
        DOMAIN, "list_recipes", list_recipes, supports_response=SupportsResponse.ONLY
    )

    await hass.http.async_register_static_paths(
        [StaticPathConfig(URL_BASE, os.path.join(os.path.dirname(__file__), "frontend"), True)]
    )
    await async_register_panel(
        hass,
        frontend_url_path="anova-oven",
        webcomponent_name="anova-oven-panel",
        sidebar_title=conf["sidebar_title"],
        sidebar_icon=conf["sidebar_icon"],
        module_url=f"{URL_BASE}/anova-oven-panel.js?v={VERSION}",
        embed_iframe=False,
        require_admin=False,
        config={"ovens": ovens},
    )
    return True
