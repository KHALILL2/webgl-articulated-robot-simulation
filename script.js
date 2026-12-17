/**
 * 2D articulated robot simulation rendered with raw WebGL 1.0.
 * Every robot segment reuses a single unit quad (2 triangles, 6 vertices)
 * transformed by column-major 3x3 homogeneous matrices and a flat RGBA color.
 * World coordinates are isotropic: Y spans [-1, 1] and X spans [-aspect, aspect],
 * with the origin at the center of the canvas.
 */
(function () {
  "use strict";

  const canvas = document.getElementById("gl-canvas");
  const errorBox = document.getElementById("webgl-error");
  const gl = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");

  if (!gl) {
    errorBox.hidden = false;
    return;
  }

  const vertexShaderSource = `
    attribute vec2 aPosition;
    uniform mat3 uMatrix;

    void main() {
      vec3 transformed = uMatrix * vec3(aPosition, 1.0);
      gl_Position = vec4(transformed.xy, 0.0, 1.0);
    }
  `;

  const fragmentShaderSource = `
    precision mediump float;
    uniform vec4 uColor;

    void main() {
      gl_FragColor = uColor;
    }
  `;

  /**
   * Compiles a single WebGL vertex or fragment shader.
   * @param {number} type WebGL shader enum (`gl.VERTEX_SHADER` or `gl.FRAGMENT_SHADER`).
   * @param {string} source GLSL ES 1.00 source string.
   * @returns {WebGLShader | null}
   */
  function compileShader(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);

    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error("Shader compile error:", gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  /**
   * Links vertex and fragment shaders into an active WebGL program.
   * @param {string} vsSource Vertex shader GLSL source.
   * @param {string} fsSource Fragment shader GLSL source.
   * @returns {WebGLProgram | null}
   */
  function createProgram(vsSource, fsSource) {
    const vertexShader = compileShader(gl.VERTEX_SHADER, vsSource);
    const fragmentShader = compileShader(gl.FRAGMENT_SHADER, fsSource);
    if (!vertexShader || !fragmentShader) {
      return null;
    }

    const program = gl.createProgram();
    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error("Program link error:", gl.getProgramInfoLog(program));
      gl.deleteProgram(program);
      return null;
    }
    return program;
  }

  const program = createProgram(vertexShaderSource, fragmentShaderSource);
  if (!program) {
    errorBox.hidden = false;
    errorBox.textContent = "Failed to initialize WebGL shaders.";
    return;
  }

  gl.useProgram(program);

  const aPositionLoc = gl.getAttribLocation(program, "aPosition");
  const uMatrixLoc = gl.getUniformLocation(program, "uMatrix");
  const uColorLoc = gl.getUniformLocation(program, "uColor");

  // Unit square [-0.5, 0.5]^2 split into two CCW triangles (6 vertices).
  const quadVertices = new Float32Array([
    -0.5, -0.5,
     0.5, -0.5,
     0.5,  0.5,
    -0.5, -0.5,
     0.5,  0.5,
    -0.5,  0.5
  ]);

  const positionBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, quadVertices, gl.STATIC_DRAW);

  gl.enableVertexAttribArray(aPositionLoc);
  gl.vertexAttribPointer(aPositionLoc, 2, gl.FLOAT, false, 0, 0);

  // WebGL 1.0 requires transpose=false in uniformMatrix3fv, so all 3x3 matrices
  // are stored in column-major order (each consecutive triplet is one column).
  const mat3 = {
    translation(tx, ty) {
      return [
        1,  0,  0,
        0,  1,  0,
        tx, ty, 1
      ];
    },

    /**
     * Builds a 2D counter-clockwise rotation matrix.
     * @param {number} angleRad Rotation angle in radians.
     * @returns {number[]} Column-major 3x3 matrix.
     */
    rotation(angleRad) {
      const c = Math.cos(angleRad);
      const s = Math.sin(angleRad);
      return [
         c, s, 0,
        -s, c, 0,
         0, 0, 1
      ];
    },

    scaling(sx, sy) {
      return [
        sx, 0,  0,
        0,  sy, 0,
        0,  0,  1
      ];
    },

    /**
     * Multiplies two column-major 3x3 matrices (A * B).
     * When applied to a column vector (A * B * v), transform B takes effect first.
     * @param {number[]} a Left-hand 3x3 matrix.
     * @param {number[]} b Right-hand 3x3 matrix.
     * @returns {number[]} Column-major product matrix.
     */
    multiply(a, b) {
      const a00 = a[0], a10 = a[1], a20 = a[2];
      const a01 = a[3], a11 = a[4], a21 = a[5];
      const a02 = a[6], a12 = a[7], a22 = a[8];

      const b00 = b[0], b10 = b[1], b20 = b[2];
      const b01 = b[3], b11 = b[4], b21 = b[5];
      const b02 = b[6], b12 = b[7], b22 = b[8];

      return [
        a00 * b00 + a01 * b10 + a02 * b20,
        a10 * b00 + a11 * b10 + a12 * b20,
        a20 * b00 + a21 * b10 + a22 * b20,

        a00 * b01 + a01 * b11 + a02 * b21,
        a10 * b01 + a11 * b11 + a12 * b21,
        a20 * b01 + a21 * b11 + a22 * b21,

        a00 * b02 + a01 * b12 + a02 * b22,
        a10 * b02 + a11 * b12 + a12 * b22,
        a20 * b02 + a21 * b12 + a22 * b22
      ];
    }
  };

  /**
   * Creates an aspect-ratio projection matrix mapping isotropic world units
   * into WebGL clip space so rotations do not introduce shear distortion.
   * @param {number} width Canvas width in pixels.
   * @param {number} height Canvas height in pixels.
   * @returns {number[]} Column-major 3x3 projection matrix.
   */
  function createProjection(width, height) {
    return mat3.scaling(height / width, 1);
  }

  /**
   * Composes a local T * R * S transform for a leaf geometry quad.
   * Scaling is applied first so non-uniform dimensions do not distort rotation
   * or offset the translation vector.
   * @param {number} tx Local X offset in world units.
   * @param {number} ty Local Y offset in world units.
   * @param {number} angleRad Local rotation in radians.
   * @param {number} sx Width in world units.
   * @param {number} sy Height in world units.
   * @returns {number[]} Column-major 3x3 matrix.
   */
  function composeTRS(tx, ty, angleRad, sx, sy) {
    const t = mat3.translation(tx, ty);
    const r = mat3.rotation(angleRad);
    const s = mat3.scaling(sx, sy);
    return mat3.multiply(t, mat3.multiply(r, s));
  }

  /**
   * Composes a rigid parent-child joint frame (T * R).
   * Scaling is intentionally omitted so child segments (such as forearms or
   * hands) never inherit non-uniform scale or shear from parent limbs.
   * @param {number} tx Pivot X position relative to parent frame.
   * @param {number} ty Pivot Y position relative to parent frame.
   * @param {number} angleRad Joint angle in radians.
   * @returns {number[]} Column-major 3x3 rigid transform matrix.
   */
  function composeJoint(tx, ty, angleRad) {
    return mat3.multiply(mat3.translation(tx, ty), mat3.rotation(angleRad));
  }

  const COLORS = {
    background: [19 / 255, 27 / 255, 46 / 255, 1.0],
    ground:     [0.20, 0.26, 0.36, 1.0],
    torso:      [0.45, 0.54, 0.66, 1.0],
    chestPanel: [0.22, 0.29, 0.40, 1.0],
    darkTrim:   [0.16, 0.21, 0.30, 1.0],
    head:       [0.58, 0.66, 0.76, 1.0],
    visor:      [0.08, 0.11, 0.18, 1.0],
    accent:     [0.22, 0.74, 0.97, 1.0],
    limb:       [0.48, 0.56, 0.68, 1.0],
    forearm:    [0.58, 0.66, 0.76, 1.0],
    joint:      [0.88, 0.62, 0.24, 1.0]
  };

  // Joint angle limits in radians.
  const LIMITS = {
    head:       { min: -0.55, max: 0.55 },
    leftArm:    { min: -2.80, max: 0.05 },
    rightArm:   { min: -0.05, max: 2.80 },
    leftElbow:  { min: -2.20, max: 0.00 },
    rightElbow: { min:  0.00, max: 2.20 },
    leg:        { min: -0.65, max: 0.65 }
  };

  const RIG = {
    rootBaseY: -0.06,
    groundCenterY: -0.73,
    groundHeight: 0.02,
    wrapMargin: 0.35,
    neckY: 0.24,
    shoulderX: 0.195,
    shoulderY: 0.14,
    upperArmLen: 0.22,
    forearmLen: 0.21,
    hipX: 0.085,
    hipY: -0.20,
    legLen: 0.42
  };

  const WALK = {
    frequencyRadPerSec: 5.0,
    speedUnitsPerSec: 0.42,
    bounceAmplitude: 0.018,
    maxDeltaSec: 0.05
  };

  const STEPS = {
    move: 0.08,
    head: 0.12,
    arm: 0.18,
    elbow: 0.18,
    leg: 0.12
  };

  const DEFAULT_STATE = {
    robotX: 0.0,
    headAngle: 0.0,
    leftArmAngle: 0.0,
    rightArmAngle: 0.0,
    leftElbowAngle: 0.0,
    rightElbowAngle: 0.0,
    leftLegAngle: 0.0,
    rightLegAngle: 0.0,
    isWalking: false,
    walkPhase: 0.0
  };

  const state = Object.assign({}, DEFAULT_STATE);

  /**
   * Clamps a numeric angle or scalar into [min, max].
   * @param {number} value Input value (e.g., joint angle in radians).
   * @param {number} min Inclusive lower bound.
   * @param {number} max Inclusive upper bound.
   * @returns {number}
   */
  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function wrapRobotX() {
    const aspect = canvas.width / canvas.height;
    const wrapEdge = aspect + RIG.wrapMargin;
    if (state.robotX > wrapEdge) {
      state.robotX = -wrapEdge;
    } else if (state.robotX < -wrapEdge) {
      state.robotX = wrapEdge;
    }
  }

  /**
   * Draws one rectangular robot part by transforming the shared unit quad
   * relative to a parent joint frame.
   * @param {number[]} parentFrame Parent 3x3 frame matrix.
   * @param {number} tx Local center X offset relative to parentFrame.
   * @param {number} ty Local center Y offset relative to parentFrame.
   * @param {number} sx Part width in world units.
   * @param {number} sy Part height in world units.
   * @param {number[]} color RGBA color array with components in [0, 1].
   */
  function drawPart(parentFrame, tx, ty, sx, sy, color) {
    const modelMatrix = mat3.multiply(parentFrame, composeTRS(tx, ty, 0, sx, sy));
    gl.uniformMatrix3fv(uMatrixLoc, false, modelMatrix);
    gl.uniform4fv(uColorLoc, color);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  /**
   * Renders a leg around its hip pivot. The leg quad is shifted by -legLen / 2
   * along local Y so rotation occurs at the hip joint instead of the leg center.
   * @param {number[]} rootFrame Robot root 3x3 matrix.
   * @param {number} hipX Horizontal hip offset from torso center.
   * @param {number} legAngle Hip rotation in radians.
   */
  function drawLeg(rootFrame, hipX, legAngle) {
    const legFrame = mat3.multiply(rootFrame, composeJoint(hipX, RIG.hipY, legAngle));

    drawPart(legFrame, 0, -RIG.legLen * 0.5, 0.09, RIG.legLen, COLORS.limb);
    drawPart(legFrame, 0, -0.20, 0.096, 0.045, COLORS.darkTrim);
    drawPart(legFrame, 0, -0.43, 0.13, 0.06, COLORS.forearm);
    drawPart(legFrame, 0, 0, 0.068, 0.068, COLORS.joint);
  }

  /**
   * Renders a two-segment arm (upper arm + child forearm) with hierarchical
   * pivot coupling at the shoulder and elbow.
   * @param {number[]} rootFrame Robot root 3x3 matrix.
   * @param {number} shoulderX Horizontal shoulder offset from torso center.
   * @param {number} shoulderAngle Shoulder rotation in radians.
   * @param {number} elbowAngle Elbow rotation relative to the upper arm in radians.
   */
  function drawArm(rootFrame, shoulderX, shoulderAngle, elbowAngle) {
    const upperArmFrame = mat3.multiply(
      rootFrame,
      composeJoint(shoulderX, RIG.shoulderY, shoulderAngle)
    );

    // Offset by -upperArmLen / 2 so the shoulder pivot sits at the top edge.
    drawPart(upperArmFrame, 0, -RIG.upperArmLen * 0.5, 0.075, RIG.upperArmLen, COLORS.limb);
    drawPart(upperArmFrame, 0, 0, 0.064, 0.064, COLORS.joint);

    // Multiply onto upperArmFrame so the elbow stays attached at (0, -upperArmLen).
    const forearmFrame = mat3.multiply(
      upperArmFrame,
      composeJoint(0, -RIG.upperArmLen, elbowAngle)
    );

    drawPart(forearmFrame, 0, -RIG.forearmLen * 0.5, 0.065, RIG.forearmLen, COLORS.forearm);
    drawPart(forearmFrame, 0, -0.22, 0.075, 0.05, COLORS.darkTrim);
    drawPart(forearmFrame, 0, 0, 0.054, 0.054, COLORS.joint);
  }

  /**
   * Clears the canvas and renders the ground line and full robot hierarchy.
   */
  function drawScene() {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(
      COLORS.background[0],
      COLORS.background[1],
      COLORS.background[2],
      COLORS.background[3]
    );
    gl.clear(gl.COLOR_BUFFER_BIT);

    const aspect = canvas.width / canvas.height;
    const projection = createProjection(canvas.width, canvas.height);

    drawPart(
      projection,
      0,
      RIG.groundCenterY,
      aspect * 2.2,
      RIG.groundHeight,
      COLORS.ground
    );

    const walkBounce = state.isWalking
      ? Math.abs(Math.sin(state.walkPhase)) * WALK.bounceAmplitude
      : 0.0;
    const rootFrame = mat3.multiply(
      projection,
      mat3.translation(state.robotX, RIG.rootBaseY + walkBounce)
    );

    // Draw legs before torso so hip tops sit cleanly behind the waist trim.
    drawLeg(rootFrame, -RIG.hipX, state.leftLegAngle);
    drawLeg(rootFrame,  RIG.hipX, state.rightLegAngle);

    // Torso and fixed neck stem.
    drawPart(rootFrame, 0, 0, 0.30, 0.38, COLORS.torso);
    drawPart(rootFrame, 0, 0.04, 0.20, 0.16, COLORS.chestPanel);
    drawPart(rootFrame, 0, 0.04, 0.06, 0.06, COLORS.accent);
    drawPart(rootFrame, 0, -0.155, 0.28, 0.045, COLORS.darkTrim);
    drawPart(rootFrame, 0, 0.215, 0.08, 0.05, COLORS.darkTrim);

    // Head frame pivots at the neck joint so head, visor, eyes, and antenna move together.
    const headFrame = mat3.multiply(rootFrame, composeJoint(0, RIG.neckY, state.headAngle));
    drawPart(headFrame, 0, 0.10, 0.24, 0.20, COLORS.head);
    drawPart(headFrame, 0, 0.12, 0.18, 0.06, COLORS.visor);
    drawPart(headFrame, -0.045, 0.12, 0.035, 0.035, COLORS.accent);
    drawPart(headFrame,  0.045, 0.12, 0.035, 0.035, COLORS.accent);
    drawPart(headFrame, 0, 0.23, 0.02, 0.06, COLORS.darkTrim);
    drawPart(headFrame, 0, 0.265, 0.045, 0.03, COLORS.accent);
    drawPart(headFrame, 0, 0, 0.05, 0.03, COLORS.joint);

    drawArm(rootFrame, -RIG.shoulderX, state.leftArmAngle, state.leftElbowAngle);
    drawArm(rootFrame,  RIG.shoulderX, state.rightArmAngle, state.rightElbowAngle);
  }

  const walkBtn = document.getElementById("btn-walk");
  let animationFrameId = null;
  let lastTimestampMs = null;

  function updateWalkButtonUI() {
    walkBtn.textContent = state.isWalking ? "Stop" : "Walk";
    walkBtn.setAttribute("aria-pressed", String(state.isWalking));
    walkBtn.classList.toggle("is-active", state.isWalking);
  }

  function stopWalking() {
    if (!state.isWalking) {
      return;
    }
    state.isWalking = false;
    if (animationFrameId !== null) {
      cancelAnimationFrame(animationFrameId);
      animationFrameId = null;
    }
    lastTimestampMs = null;
    updateWalkButtonUI();
    drawScene();
  }

  /**
   * Advances the walk cycle using frame-rate-independent delta time.
   * @param {number} timestampMs High-resolution timestamp in milliseconds from requestAnimationFrame.
   */
  function animateWalk(timestampMs) {
    if (!state.isWalking) {
      animationFrameId = null;
      lastTimestampMs = null;
      return;
    }

    if (lastTimestampMs === null) {
      lastTimestampMs = timestampMs;
    }
    // Clamp dt so tab switches do not produce large position jumps.
    const dt = Math.min((timestampMs - lastTimestampMs) / 1000, WALK.maxDeltaSec);
    lastTimestampMs = timestampMs;

    state.walkPhase += dt * WALK.frequencyRadPerSec;
    state.robotX += dt * WALK.speedUnitsPerSec;
    wrapRobotX();

    // A single sine wave with opposite signs keeps opposing arms and legs out of phase.
    const swing = Math.sin(state.walkPhase);
    state.leftLegAngle = 0.34 * swing;
    state.rightLegAngle = -0.34 * swing;
    state.rightArmAngle = 0.25 + 0.22 * swing;
    state.leftArmAngle = -0.25 + 0.22 * swing;
    state.rightElbowAngle = 0.26 + 0.14 * swing;
    state.leftElbowAngle = -0.26 + 0.14 * swing;

    drawScene();
    animationFrameId = requestAnimationFrame(animateWalk);
  }

  function toggleWalking() {
    if (state.isWalking) {
      stopWalking();
    } else {
      state.isWalking = true;
      lastTimestampMs = null;
      updateWalkButtonUI();
      animationFrameId = requestAnimationFrame(animateWalk);
    }
  }

  /**
   * Stops any active walk cycle and restores the robot to its default standing pose.
   */
  function resetRobot() {
    stopWalking();
    Object.assign(state, DEFAULT_STATE);
    drawScene();
  }

  function adjustJoint(key, deltaRad, limit, stopsWalk) {
    if (stopsWalk) {
      stopWalking();
    }
    state[key] = clamp(state[key] + deltaRad, limit.min, limit.max);
    drawScene();
  }

  document.getElementById("btn-move-left").addEventListener("click", () => {
    state.robotX -= STEPS.move;
    wrapRobotX();
    drawScene();
  });

  document.getElementById("btn-move-right").addEventListener("click", () => {
    state.robotX += STEPS.move;
    wrapRobotX();
    drawScene();
  });

  walkBtn.addEventListener("click", toggleWalking);
  document.getElementById("btn-reset").addEventListener("click", resetRobot);

  // Positive (CCW) rotation tilts the head left; negative (CW) tilts right.
  document.getElementById("btn-head-left").addEventListener("click", () => {
    adjustJoint("headAngle", STEPS.head, LIMITS.head, false);
  });
  document.getElementById("btn-head-right").addEventListener("click", () => {
    adjustJoint("headAngle", -STEPS.head, LIMITS.head, false);
  });

  // Left arm rotates CW (negative) to raise outward; right arm rotates CCW (positive).
  document.getElementById("btn-left-arm-up").addEventListener("click", () => {
    adjustJoint("leftArmAngle", -STEPS.arm, LIMITS.leftArm, true);
  });
  document.getElementById("btn-left-arm-down").addEventListener("click", () => {
    adjustJoint("leftArmAngle", STEPS.arm, LIMITS.leftArm, true);
  });

  document.getElementById("btn-right-arm-up").addEventListener("click", () => {
    adjustJoint("rightArmAngle", STEPS.arm, LIMITS.rightArm, true);
  });
  document.getElementById("btn-right-arm-down").addEventListener("click", () => {
    adjustJoint("rightArmAngle", -STEPS.arm, LIMITS.rightArm, true);
  });

  document.getElementById("btn-left-elbow-bend").addEventListener("click", () => {
    adjustJoint("leftElbowAngle", -STEPS.elbow, LIMITS.leftElbow, true);
  });
  document.getElementById("btn-left-elbow-straighten").addEventListener("click", () => {
    adjustJoint("leftElbowAngle", STEPS.elbow, LIMITS.leftElbow, true);
  });

  document.getElementById("btn-right-elbow-bend").addEventListener("click", () => {
    adjustJoint("rightElbowAngle", STEPS.elbow, LIMITS.rightElbow, true);
  });
  document.getElementById("btn-right-elbow-straighten").addEventListener("click", () => {
    adjustJoint("rightElbowAngle", -STEPS.elbow, LIMITS.rightElbow, true);
  });

  document.getElementById("btn-left-leg-forward").addEventListener("click", () => {
    adjustJoint("leftLegAngle", STEPS.leg, LIMITS.leg, true);
  });
  document.getElementById("btn-left-leg-back").addEventListener("click", () => {
    adjustJoint("leftLegAngle", -STEPS.leg, LIMITS.leg, true);
  });

  document.getElementById("btn-right-leg-forward").addEventListener("click", () => {
    adjustJoint("rightLegAngle", STEPS.leg, LIMITS.leg, true);
  });
  document.getElementById("btn-right-leg-back").addEventListener("click", () => {
    adjustJoint("rightLegAngle", -STEPS.leg, LIMITS.leg, true);
  });

  drawScene();
})();
