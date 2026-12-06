"""Build sculpted spacecraft.glb asset headlessly via Blender 5.x Python API."""

import math
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector

OUT_PATH = Path("/Users/matt/space-physics-lab/web/public/models/spacecraft.glb")
OUT_PATH.parent.mkdir(parents=True, exist_ok=True)


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_pbr_material(
    name: str,
    base_color: tuple[float, float, float, float],
    metallic: float = 0.0,
    roughness: float = 0.4,
    coat_weight: float = 0.0,
    emission_color: tuple[float, float, float, float] | None = None,
    emission_strength: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf is not None:
        bsdf.inputs["Base Color"].default_value = base_color
        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Roughness"].default_value = roughness
        if "Coat Weight" in bsdf.inputs:
            bsdf.inputs["Coat Weight"].default_value = coat_weight
        if emission_color is not None and "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = emission_color
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def add_cylinder(
    name: str,
    radius: float,
    depth: float,
    vertices: int,
    location: tuple[float, float, float],
    rotation_deg: tuple[float, float, float],
    mat: bpy.types.Material,
    bevel_width: float = 0.0,
) -> bpy.types.Object:
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=vertices,
        radius=radius,
        depth=depth,
        location=location,
        rotation=tuple(math.radians(a) for a in rotation_deg),
    )
    obj = bpy.context.active_object
    obj.name = name
    obj.data.materials.append(mat)
    if bevel_width > 0.0:
        bev = obj.modifiers.new(name="Bevel", type="BEVEL")
        bev.width = bevel_width
        bev.segments = 2
    return obj


def add_box(
    name: str,
    size_xyz: tuple[float, float, float],
    location: tuple[float, float, float],
    rotation_deg: tuple[float, float, float],
    mat: bpy.types.Material,
    bevel_width: float = 0.015,
) -> bpy.types.Object:
    bpy.ops.mesh.primitive_cube_add(
        size=1.0,
        location=location,
        rotation=tuple(math.radians(a) for a in rotation_deg),
    )
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size_xyz
    bpy.ops.object.transform_apply(scale=True)
    obj.data.materials.append(mat)
    if bevel_width > 0.0:
        bev = obj.modifiers.new(name="Bevel", type="BEVEL")
        bev.width = bevel_width
        bev.segments = 2
    return obj


def build_parabolic_dish(
    name: str, mat_dish: bpy.types.Material, mat_strut: bpy.types.Material
) -> None:
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    rings = 16
    segs = 40
    r_max = 0.48
    focal = 0.42
    verts_grid: list[list[bmesh.types.BMVert]] = []

    center_v = bm.verts.new(Vector((0.0, 0.0, 0.22)))
    for i in range(1, rings + 1):
        t = i / rings
        r = r_max * t
        z = 0.22 + (r * r) / (4.0 * focal)
        ring: list[bmesh.types.BMVert] = []
        for j in range(segs):
            ang = (2.0 * math.pi * j) / segs
            ring.append(bm.verts.new(Vector((r * math.cos(ang), r * math.sin(ang), z))))
        verts_grid.append(ring)

    first_ring = verts_grid[0]
    for j in range(segs):
        bm.faces.new((center_v, first_ring[j], first_ring[(j + 1) % segs]))

    for i in range(rings - 1):
        r0 = verts_grid[i]
        r1 = verts_grid[i + 1]
        for j in range(segs):
            jn = (j + 1) % segs
            bm.faces.new((r0[j], r1[j], r1[jn], r0[jn]))

    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()

    dish_obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(dish_obj)
    dish_obj.data.materials.append(mat_dish)
    solid = dish_obj.modifiers.new(name="Solidify", type="SOLIDIFY")
    solid.thickness = 0.018

    for p in dish_obj.data.polygons:
        p.use_smooth = True

    # Feed horn & tripod struts pointing +Z
    add_cylinder("FeedHorn", 0.045, 0.11, 20, (0.0, 0.0, 0.56), (0, 0, 0), mat_strut, 0.006)
    for k in range(3):
        ang = k * (2.0 * math.pi / 3.0)
        mid_r = 0.22
        add_cylinder(
            f"DishStrut_{k}",
            0.012,
            0.44,
            10,
            (mid_r * math.cos(ang), mid_r * math.sin(ang), 0.42),
            (-math.degrees(0.55 * math.sin(ang)), math.degrees(0.55 * math.cos(ang)), 0.0),
            mat_strut,
        )


def build_thruster_bell(
    name: str, mat_ti: bpy.types.Material, mat_glow: bpy.types.Material
) -> None:
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    rings = 14
    segs = 32
    grid: list[list[bmesh.types.BMVert]] = []
    for i in range(rings + 1):
        t = i / rings
        z = -0.26 - t * 0.24
        r = 0.07 + 0.11 * math.pow(t, 0.65)
        ring: list[bmesh.types.BMVert] = []
        for j in range(segs):
            ang = (2.0 * math.pi * j) / segs
            ring.append(bm.verts.new(Vector((r * math.cos(ang), r * math.sin(ang), z))))
        grid.append(ring)

    for i in range(rings):
        for j in range(segs):
            jn = (j + 1) % segs
            bm.faces.new((grid[i][j], grid[i][jn], grid[i + 1][jn], grid[i + 1][j]))

    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()

    bell = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(bell)
    bell.data.materials.append(mat_ti)
    solid = bell.modifiers.new(name="Solidify", type="SOLIDIFY")
    solid.thickness = 0.012
    for p in bell.data.polygons:
        p.use_smooth = True

    add_cylinder("EngineGlowCore", 0.068, 0.04, 24, (0.0, 0.0, -0.34), (0, 0, 0), mat_glow)


def main() -> None:
    clear_scene()

    gold_mli = make_pbr_material(
        "GoldMLI", (0.86, 0.62, 0.14, 1.0), metallic=0.92, roughness=0.26, coat_weight=0.35
    )
    dish_ceramic = make_pbr_material(
        "DishCeramic", (0.93, 0.94, 0.96, 1.0), metallic=0.05, roughness=0.24, coat_weight=0.45
    )
    alu_strut = make_pbr_material(
        "AluStrut", (0.72, 0.75, 0.80, 1.0), metallic=0.88, roughness=0.22
    )
    carbon_dark = make_pbr_material(
        "CarbonComposite", (0.08, 0.09, 0.12, 1.0), metallic=0.25, roughness=0.42
    )
    solar_cell = make_pbr_material(
        "SolarCell", (0.04, 0.11, 0.24, 1.0), metallic=0.45, roughness=0.14, coat_weight=0.85
    )
    titanium = make_pbr_material(
        "TitaniumNozzle", (0.42, 0.44, 0.49, 1.0), metallic=0.9, roughness=0.32
    )
    engine_glow = make_pbr_material(
        "EnginePlume",
        (0.35, 0.85, 1.0, 1.0),
        metallic=0.0,
        roughness=0.2,
        emission_color=(0.35, 0.85, 1.0, 1.0),
        emission_strength=3.5,
    )

    # Central octagonal foil-wrapped spacecraft bus
    add_cylinder(
        "SpacecraftBus", 0.34, 0.48, 8, (0.0, 0.0, 0.0), (0, 0, 22.5), gold_mli, bevel_width=0.02
    )
    add_cylinder(
        "TopDeckCollar", 0.35, 0.04, 16, (0.0, 0.0, 0.22), (0, 0, 0), carbon_dark, bevel_width=0.008
    )
    add_cylinder(
        "AftCollar", 0.31, 0.05, 16, (0.0, 0.0, -0.24), (0, 0, 0), carbon_dark, bevel_width=0.008
    )

    # Thermal radiators & star tracker baffle
    add_box("Radiator_Front", (0.28, 0.04, 0.24), (0.0, 0.33, 0.0), (0, 0, 0), alu_strut, 0.006)
    add_box("Radiator_Back", (0.28, 0.04, 0.24), (0.0, -0.33, 0.0), (0, 0, 0), alu_strut, 0.006)
    add_cylinder(
        "StarTracker", 0.06, 0.18, 16, (0.22, 0.22, 0.12), (-32, 32, 0), carbon_dark, 0.008
    )

    # High-gain parabolic dish oriented +Z
    build_parabolic_dish("HighGainDish", dish_ceramic, alu_strut)

    # Titanium aft engine bell oriented -Z
    build_thruster_bell("ThrusterBell", titanium, engine_glow)

    # Dual articulated solar array wings along +/-X
    for side in (-1.0, 1.0):
        tag = "Right" if side > 0 else "Left"
        add_cylinder(
            f"SolarBoom_{tag}",
            0.022,
            0.28,
            12,
            (side * 0.44, 0.0, 0.0),
            (0.0, 90.0, 0.0),
            alu_strut,
        )
        # 2 solar panels per wing
        for idx, offset_x in enumerate((0.88, 1.48)):
            add_box(
                f"SolarFrame_{tag}_{idx}",
                (0.56, 0.42, 0.022),
                (side * offset_x, 0.0, 0.0),
                (22.0, 0.0, 0.0),
                alu_strut,
                bevel_width=0.005,
            )
            add_box(
                f"SolarCells_{tag}_{idx}",
                (0.51, 0.37, 0.028),
                (side * offset_x, 0.0, 0.0),
                (22.0, 0.0, 0.0),
                solar_cell,
                bevel_width=0.003,
            )

    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=str(OUT_PATH),
        export_format="GLB",
        export_materials="EXPORT",
        export_yup=True,
    )
    print(f"Exported {OUT_PATH}")


if __name__ == "__main__":
    main()
