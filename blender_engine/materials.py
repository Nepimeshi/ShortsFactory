"""Principled BSDF material parser and builder for Blender 5.3."""

from __future__ import annotations

import re
from typing import Dict, Optional, Tuple

import bpy


def hex_to_rgba(hex_str: str, alpha: float = 1.0) -> Tuple[float, float, float, float]:
    cleaned = hex_str.strip().lstrip("#")
    if len(cleaned) == 3:
        cleaned = "".join(c * 2 for c in cleaned)
    if len(cleaned) != 6:
        return (0.7, 0.75, 0.8, alpha)
    r = int(cleaned[0:2], 16) / 255.0
    g = int(cleaned[2:4], 16) / 255.0
    b = int(cleaned[4:6], 16) / 255.0
    # Convert sRGB hex to approximate linear space for Blender Cycles
    def to_lin(c: float) -> float:
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return (to_lin(r), to_lin(g), to_lin(b), alpha)


def parse_material_spec(description: str) -> Dict[str, object]:
    """Parse structured key=value hints and material keywords into BSDF parameters."""
    text = description or ""
    lower = text.lower()

    params: Dict[str, object] = {
        "base_color": (0.55, 0.58, 0.63, 1.0),
        "metallic": 0.0,
        "roughness": 0.45,
        "ior": 1.45,
        "transmission": 0.0,
        "alpha": 1.0,
        "emission_color": None,
        "emission_strength": 0.0,
    }

    # Semantic material presets (overridden by explicit key=value fields below)
    if any(k in lower for k in ["stainless", "steel", "aluminum", "brushed", "metal"]):
        params["metallic"] = 0.9
        params["roughness"] = 0.25
        params["base_color"] = hex_to_rgba("#b4bec8")
    elif "copper" in lower:
        params["metallic"] = 0.95
        params["roughness"] = 0.2
        params["base_color"] = hex_to_rgba("#d97c46")
    elif "ceramic" in lower:
        params["metallic"] = 0.0
        params["roughness"] = 0.2
        params["base_color"] = hex_to_rgba("#e8e6df")
    elif any(k in lower for k in ["polymer", "abs", "plastic"]):
        params["metallic"] = 0.0
        params["roughness"] = 0.45
        params["base_color"] = hex_to_rgba("#d9a326")
    elif any(k in lower for k in ["mica", "glass", "translucent", "transparent"]):
        params["metallic"] = 0.0
        params["roughness"] = 0.16
        params["transmission"] = 0.68
        params["ior"] = 1.54
        params["base_color"] = hex_to_rgba("#cce8f4")
    elif "charcoal" in lower or "studio surface" in lower:
        params["metallic"] = 0.0
        params["roughness"] = 0.85
        params["base_color"] = hex_to_rgba("#12151a")

    # Explicit hex colors: prioritize baseColor / color vs emissionColor
    base_hex = re.search(r"baseColor\s*=\s*(#[0-9a-fA-F]{3,6})", text)
    if base_hex:
        params["base_color"] = hex_to_rgba(base_hex.group(1))
    else:
        any_hex = re.findall(r"#[0-9a-fA-F]{3,6}", text)
        if any_hex:
            params["base_color"] = hex_to_rgba(any_hex[0])

    em_hex = re.search(r"emissionColor\s*=\s*(#[0-9a-fA-F]{3,6})", text)
    if em_hex:
        params["emission_color"] = hex_to_rgba(em_hex.group(1))
    else:
        any_hex = re.findall(r"#[0-9a-fA-F]{3,6}", text)
        if len(any_hex) > 1:
            params["emission_color"] = hex_to_rgba(any_hex[1])
        elif any_hex and ("emission" in lower or "emissive" in lower or "glow" in lower):
            params["emission_color"] = hex_to_rgba(any_hex[0])

    # Explicit numeric properties
    for key, regex in [
        ("metallic", r"metallic\s*=\s*([0-9]*\.?[0-9]+)"),
        ("roughness", r"roughness\s*=\s*([0-9]*\.?[0-9]+)"),
        ("ior", r"ior\s*=\s*([0-9]*\.?[0-9]+)"),
        ("transmission", r"transmission\s*=\s*([0-9]*\.?[0-9]+)"),
        ("alpha", r"alpha\s*=\s*([0-9]*\.?[0-9]+)"),
        ("emission_strength", r"emission(?:Strength)?\s*=\s*([0-9]*\.?[0-9]+)"),
    ]:
        m = re.search(regex, text, re.IGNORECASE)
        if m:
            params[key] = float(m.group(1))

    if params["emission_strength"] == 0.0 and any(
        k in lower for k in ["glow", "emissive", "flash", "neon", "photon"]
    ):
        params["emission_strength"] = 2.5

    if params["emission_color"] is None and float(params["emission_strength"]) > 0.0:
        params["emission_color"] = params["base_color"]

    return params


def set_bsdf_input(bsdf: bpy.types.Node, names: Tuple[str, ...], value: object) -> None:
    for name in names:
        sock = bsdf.inputs.get(name)
        if sock is not None:
            sock.default_value = value
            return


def create_material(name: str, description: str) -> bpy.types.Material:
    """Create a Principled BSDF material matching description."""
    mat = bpy.data.materials.new(name=name)
    if mat.node_tree is None:
        mat.use_nodes = True

    nt = mat.node_tree
    bsdf = None
    for node in nt.nodes:
        if node.type == "BSDF_PRINCIPLED":
            bsdf = node
            break
    if bsdf is None:
        nt.nodes.clear()
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    spec = parse_material_spec(description)
    set_bsdf_input(bsdf, ("Base Color",), spec["base_color"])
    set_bsdf_input(bsdf, ("Metallic",), float(spec["metallic"]))
    set_bsdf_input(bsdf, ("Roughness",), float(spec["roughness"]))
    set_bsdf_input(bsdf, ("IOR",), float(spec["ior"]))
    set_bsdf_input(bsdf, ("Transmission Weight", "Transmission"), float(spec["transmission"]))
    set_bsdf_input(bsdf, ("Alpha",), float(spec["alpha"]))

    em_strength = float(spec["emission_strength"])
    if em_strength > 0.0 and spec["emission_color"] is not None:
        set_bsdf_input(bsdf, ("Emission Color", "Emission"), spec["emission_color"])
        set_bsdf_input(bsdf, ("Emission Strength",), em_strength)
    else:
        set_bsdf_input(bsdf, ("Emission Strength",), 0.0)

    return mat


def get_principled_bsdf(mat: Optional[bpy.types.Material]) -> Optional[bpy.types.Node]:
    if mat is None or mat.node_tree is None:
        return None
    for node in mat.node_tree.nodes:
        if node.type == "BSDF_PRINCIPLED":
            return node
    return None
