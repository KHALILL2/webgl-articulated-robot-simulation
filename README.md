# WebGL 2D Articulated Robot Simulation

## Overview

Interactive 2D articulated robot simulation built with vanilla HTML, CSS, JavaScript, and raw WebGL 1.0. Every segment of the robot is drawn from a single unit square vertex buffer transformed by a hierarchy of column-major 3x3 homogeneous matrices. Joint rotations and whole-body translation are controllable individually or driven by a continuous walk cycle.

## Features

- Multi-part 2D robot assembled from torso, chest panel, waist trim, neck, head, visor, eyes, antenna, upper arms, forearms, hands, legs, boots, and pivot joint pins.
- Independent rotation controls for the head, left/right shoulders, left/right elbows, and left/right hips with clamped joint limits.
- Hierarchical shoulder-to-elbow coupling so forearms and hands remain attached and follow upper-arm rotations.
- Hierarchical neck coupling so the head, visor, eyes, and antenna rotate together around the neck pivot.
- `Walk` / `Stop` animation loop with synchronized opposite arm and leg swing, subtle vertical stride bounce, and smooth horizontal edge wrapping.
- `Reset` control to halt animation and restore the default centered standing pose.

## Computer Graphics Concepts Demonstrated

| Concept | Implementation in `script.js` |
| --- | --- |
| Single-VBO Instanced-Style Reuse | One unit square `[-0.5, 0.5]^2` made of 2 triangles (6 vertices) uploaded once to `ARRAY_BUFFER` and drawn per part via `gl.drawArrays(gl.TRIANGLES, 0, 6)`. |
| GLSL Shaders & Uniforms | Vertex shader multiplies `aPosition` by `uniform mat3 uMatrix`; fragment shader outputs `uniform vec4 uColor`. |
| Column-Major 3x3 Matrices | `mat3` provides `translation`, `rotation`, `scaling`, and `multiply` ordered for `gl.uniformMatrix3fv(..., false, ...)`. |
| Aspect-Ratio Projection | `createProjection` scales X by `height / width` so world coordinates stay isotropic and rotations never shear. |
| `T * R * S` vs. Rigid Joint Frames | `composeTRS` scales leaf quads before rotating/translating; `composeJoint` applies `T * R` only so parent non-uniform scale never distorts child limbs. |
| Pivot-Offset Limb Rotation | Limb quads are translated by `-length / 2` along local Y so joints rotate around the shoulder, elbow, hip, and neck instead of rectangle centers. |
| Skeletal Hierarchy | `projection -> rootFrame -> headFrame / legFrame / upperArmFrame -> forearmFrame`. |
| Frame-Rate-Independent Animation | `animateWalk` uses `requestAnimationFrame` delta time (clamped to `0.05` s) and `Math.sin` phase offsets for opposite arm/leg swing. |

## Project Structure

```text
.
├── .gitignore
├── index.html
├── README.md
├── script.js
└── style.css
```

## Controls

- **Robot & Animation:** `Move Left`, `Move Right`, `Walk` / `Stop`, `Reset`
- **Head:** `Head Left`, `Head Right`
- **Left Arm & Elbow:** `Left Arm Up`, `Left Arm Down`, `Left Elbow Bend`, `Left Elbow Straighten`
- **Right Arm & Elbow:** `Right Arm Up`, `Right Arm Down`, `Right Elbow Bend`, `Right Elbow Straighten`
- **Legs:** `Left Leg Forward`, `Left Leg Back`, `Right Leg Forward`, `Right Leg Back`

## Running Locally

Open `index.html` with VS Code Live Server, or run a local static server from the project directory:

```bash
python -m http.server 8000
```

Or with Node.js:

```bash
npx serve .
```

Then open `http://localhost:8000` (or the port printed by `serve`). If WebGL fails to initialize, enable hardware/graphics acceleration in your Chrome or Edge browser settings.

## Preview Note

<!-- Add assets/preview.png and uncomment: ![Articulated Robot Preview](assets/preview.png) -->

## Technical Notes / Limitations

- Uses a fixed logical canvas resolution (`840x520`) scaled responsively with CSS.
- Implements 2D planar forward kinematics only; no inverse kinematics or self-collision detection between limbs and torso is performed.
