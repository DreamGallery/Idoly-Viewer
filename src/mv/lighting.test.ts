import assert from 'node:assert/strict';
import test from 'node:test';
import { applyEffects, createLighting, withStage, type LightingTimeline, type StageEquipment } from './lighting';

function empty(): LightingTimeline {
  return { duration: 5, profiles: [], volumes: [], equipment: [] };
}

function stage(ids: number[]): StageEquipment {
  const pivot = { position: [0, 0, 0], rotation: [0, 0, 0, 1], localRotation: [0, 0, 0, 1] };
  return {
    lights: ids.map((id) => ({ id, horizontal: pivot, vertical: pivot, spotAngle: 15, color: [0, 0, 0] })),
  };
}

function curve(a: number, b = a) {
  return [a, b].map((value, time) => ({ time, value, inSlope: 0, outSlope: 0 }));
}

function close(actual: number[], expected: number[]) {
  assert.equal(actual.length, expected.length);
  actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 1e-7, String(actual)));
}

test('switching venues offsets the song volume clips without modifying the original profile table', () => {
  const t = empty();
  t.profiles = ['a', 'b', 'c', 'spot'].map((name) => ({
    name,
    priority: 0,
    weight: 1,
    active: false,
    components: {},
  }));
  t.volumes = [{ track: 'solo', profile: 3, start: 0, duration: 4 }];
  const next = withStage(t, t.profiles.slice(1, 3));
  assert.equal(next.profiles[next.volumes[0].profile].name, 'spot');
  assert.equal(next.volumes[0].profile, 2);
  assert.equal(t.volumes[0].profile, 3);
  assert.equal(withStage(next, t.profiles.slice(0, 3)).volumes[0].profile, 3);
});

test('layered volumes hold the outgoing profile while blending the incoming one', () => {
  const t = empty();
  t.profiles = [2, 8].map((power, i) => ({
    active: false,
    name: String(i),
    priority: 200,
    weight: 0.1,
    components: { VLActorParameter: { rimPower: power, rimColor: [power, 1, 0, 1] } },
  }));
  t.volumes = [
    { track: 'cut', profile: 0, start: 0, duration: 3, fadeOut: 2 },
    { track: 'cut', profile: 1, start: 1, duration: 4, fadeIn: 2 },
  ];
  const at = createLighting(t, stage([]), { rimPower: 100 });
  const middle = at(2);
  assert.equal(at(0).lighting.rimPower, 2);
  assert.equal(at(5).lighting.rimPower, 8);
  assert.equal(middle.lighting.rimPower, 5);
  close(middle.lighting.rimColor, [5, 1, 0, 1]);
  assert.deepEqual(at(2), middle);
});

test('old timelines use neutral grading and the default fixed actor shadow', () => {
  const { lighting } = createLighting(empty(), stage([]), {})(0);
  close(lighting.highlights, [1, 1, 1, 0]);
  assert.equal(lighting.highlightsStart, 0.55);
  assert.equal(lighting.highlightsEnd, 1);
  close(lighting.splitShadows, [0.5, 0.5, 0.5, 1]);
  close(lighting.splitHighlights, [0.5, 0.5, 0.5, 1]);
  assert.equal(lighting.splitBalance, 0);
  assert.equal(lighting.shadowStrength, 1);
  assert.equal(lighting.shadowOffset, 1);
  assert.equal(lighting.shadowMode, 0);
  close(lighting.shadowAngle, [-7, 7]);
});

test('cuts blend raw grading and shadow overrides but switch shadow direction modes discretely', () => {
  const t = empty();
  t.profiles = [
    {
      name: 'default',
      active: true,
      priority: 0,
      weight: 1,
      components: {
        ColorAdjustments: { saturation: 30, postExposure: -0.25 },
        ShadowsMidtonesHighlights: { highlights: [1, 0.98, 0.96, -0.15], highlightsStart: 0.85 },
        VLActorShadow: { directionalType: 2, useOffset: 0.8 },
      },
    },
    {
      name: 'shot',
      active: false,
      priority: 100,
      weight: 1,
      components: {
        ShadowsMidtonesHighlights: { highlights: [0.8, 1, 1, 0.05], highlightsEnd: 0.9 },
        SplitToning: { shadows: [0.2, 0.2, 0.24, 1], highlights: [0.72, 0.71, 0.68, 1], balance: -5 },
        VLActorShadow: { shadowStrength: 0, useOffset: 0.5, directionalType: 0, lightDirectional: [-5, -4] },
      },
    },
  ];
  t.volumes = [{ track: 'cut', profile: 1, start: 1, duration: 3, fadeIn: 2 }];
  const at = createLighting(t, stage([]), {});
  const before = at(1).lighting;
  assert.equal(before.shadowMode, 2);
  assert.equal(before.shadowStrength, 1);
  const half = at(2).lighting;
  close(half.highlights, [0.9, 0.99, 0.98, -0.05]);
  assert.equal(half.highlightsStart, 0.85);
  assert.equal(half.highlightsEnd, 0.95);
  close(half.splitShadows, [0.35, 0.35, 0.37, 1]);
  close(half.splitHighlights, [0.61, 0.605, 0.59, 1]);
  assert.equal(half.splitBalance, -2.5);
  assert.equal(half.saturation, 30);
  assert.equal(half.postExposure, -0.25);
  assert.equal(half.shadowStrength, 0.5);
  assert.equal(half.shadowOffset, 0.65);
  assert.equal(half.shadowMode, 0);
  close(half.shadowAngle, [-6, 1.5]);
  assert.equal(at(3).lighting.shadowStrength, 0);
  assert.deepEqual(at(4).lighting, before);
  assert.deepEqual(at(2).lighting, half);
});

test('LightVolume scales actor and environment separately and keeps HDR values', () => {
  const t = empty();
  t.profiles.push({
    active: true,
    name: 'tint',
    priority: 100,
    weight: 1,
    components: {
      LightVolume: {
        actorLightColor: [3, 4, 1, 1],
        actorIntensity: 0.5,
        actorGIScale: 0.2,
        environmentColor: [1, 2, 3, 1],
        environmentIntensity: 0.1,
      },
      VLBloom: { threshold: 3, intensity: 6 },
    },
  });
  const frame = createLighting(t, stage([]), {})(0);
  close(frame.lighting.lightColor, [1.5, 2, 0.5, 0.5]);
  close(frame.environment, [0.1, 0.2, 0.3]);
  assert.equal(frame.lighting.giScale, 0.2);
  assert.equal(frame.lighting.bloomIntensity, 6);
  assert.equal(frame.lighting.bloomThreshold, 3);
});

test('fixture IDs keep their authored delay order even when one unit is disabled', () => {
  const t = empty();
  t.equipment.push({
    ids: [1, 2, 3],
    clips: [
      {
        start: 0,
        duration: 5,
        fireType: 1,
        delayInterval: 0.25,
        curves: { intensity: curve(0, 1), colorR: curve(1), colorG: curve(0.003), colorB: curve(0.5) },
      },
    ],
  });
  const at = createLighting(t, stage([3, 1, 10]), {});
  const result = at(1).beams;
  assert.deepEqual(
    result.map((b) => b.id),
    [3, 1, 10]
  );
  close(
    result.map((b) => b.intensity),
    [0.5, 1, 0]
  );
  close(result[0].color, [1, 0, 0.5]);
  t.equipment[0].clips[0].fireType = 2;
  const reverse = createLighting(t, stage([3, 1]), {})(1);
  close(
    reverse.beams.map((b) => b.intensity),
    [1, 0.5]
  );
});

test('beat timing uses clip-in and range, and arbitrary seeking does not accumulate phase', () => {
  const t = empty();
  t.equipment.push({
    ids: [0],
    clips: [
      {
        start: 1,
        duration: 4,
        clipIn: 0.25,
        bpm: 120,
        beat: 1,
        beatRangeMin: 0.25,
        beatRangeMax: 1.25,
        useLoop: true,
        curveDuration: 1,
        curves: { intensity: curve(0, 1) },
      },
    ],
  });
  const at = createLighting(t, stage([0]), {});
  assert.equal(at(1).beams[0].intensity, 0.75);
  assert.equal(at(4.75).beams[0].intensity, 0.25);
  assert.equal(at(0.9).beams[0].intensity, 0);
  assert.equal(at(1.5).beams[0].intensity, 0.75);
});

test('local tilt and pan rotate into world coordinates, aim follows a live bone', () => {
  const t = empty();
  t.equipment.push({
    ids: [2],
    target: { actor: 3, bone: 'Head' },
    clips: [
      { start: 0, duration: 2, spotAngle: 33, curves: { v0: curve(1), v1: curve(-1) } },
      { start: 2, duration: 1, curves: { v0: curve(0), v1: curve(-1) } },
      { start: 3, duration: 2, curves: { v3: curve(1) } },
    ],
  });
  const original = stage([2]);
  const at = createLighting(t, original, {});
  close(at(1).beams[0].direction, [1, 0, 0]);
  close(at(2).beams[0].direction, [0, 0, 1]);
  assert.equal(at(1).beams[0].angle, 33);
  close(
    at(4, (actor, bone) => (actor === 3 && bone === 'Head' ? [0, 0, -7] : undefined)).beams[0].direction,
    [0, 0, -1]
  );
  close(at(4).beams[0].direction, [0, 1, 0]);
});

test('the monitor decoder sleeps on black sections and wakes before a brief light cue after a seek', () => {
  const t = empty();
  t.tracks = [{ director: 'Monitor', name: 'Front_Main', clips: [{ animation: 1, start: 0, duration: 5 }] }];
  t.animations = { 1: { fps: 10, channels: [{
    property: 'm_Color.a', samples: Array.from({ length: 50 }, (_, i) => [i === 32 ? 1 : 0]),
  }] } };
  const frame = createLighting(t, stage([]), {}, { rate: 60, frames: 300 });
  assert.equal(frame(0).decodeScreen, false);
  assert.equal(frame(2.8).decodeScreen, true);
  assert.equal(frame(2.8).screen, 0);
  assert.equal(frame(3.2).screen, 1);
  assert.equal(frame(4).decodeScreen, false);
  assert.equal(frame(3.2).decodeScreen, true);
});

test('front screen samples brightness and alpha independently of audience color', () => {
  const t = empty();
  t.equipment.push({
    ids: [240],
    clips: [{ start: 0, duration: 5, curves: {}, mainColor: [0.2, 0.1, 0.7] }],
  });
  t.tracks = [1, 2].map((animation) => ({
    director: 'Monitor',
    name: 'Front_Main',
    clips: [{ animation, start: 0, duration: 5 }],
  }));
  t.animations = {
    1: { fps: 1, channels: ['r', 'g', 'b'].map((k) => ({ property: 'm_Color.' + k, samples: [[0], [1]] })) },
    2: { fps: 1, channels: [{ property: 'm_Color.a', samples: [[0.5]] }] },
  };
  const frame = createLighting(t, { lights: [], audience: { id: 240, multiplyColor: [1, 1, 1] } }, {})(0.5);
  assert.equal(frame.screen, 0.25);
  close(frame.audience, [0.2, 0.1, 0.7]);
});

test('a floor beam uses local +Y, with negative tilt reaching the stage forward axis', () => {
  const fixture = stage([81]);
  fixture.lights[0].horizontal = {
    position: [0, 0, 0],
    localRotation: [0, 0, 0, 1],
    rotation: [0, -Math.sin(Math.PI / 12), 0, Math.cos(Math.PI / 12)],
  };
  fixture.lights[0].vertical.localRotation = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];
  const t = empty();
  t.equipment.push({
    ids: [81],
    clips: [
      { start: 1, duration: 1, curves: { v0: curve(0), v1: curve(0) } },
      { start: 2, duration: 1, curves: { v0: curve(0), v1: curve(-1) } },
    ],
  });
  const at = createLighting(t, fixture, {});
  close(at(0).beams[0].direction, [-0.5, 0, Math.sqrt(0.75)]);
  close(at(1).beams[0].direction, [0, 1, 0]);
  close(at(2).beams[0].direction, [-0.5, 0, Math.sqrt(0.75)]);
});

test('a spot uses animation offsets, decoded tint and independent linear intensity', () => {
  const t = empty();
  const root = { name: 'RealLight', position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
  t.lights = [
    {
      name: 'Spot',
      pose: [root, { ...root, name: 'Spot' }],
      type: 0,
      color: [1, 1, 1, 1],
      intensity: 1,
      range: 12,
      spotAngle: 45,
      innerSpotAngle: 30,
    },
  ];
  t.tracks = [
    { name: 'Spot', director: 'Light', clips: [], animation: 1, offset: [1, 2, 3], euler: [0, 90, 0] },
    { name: 'Spot', director: 'Light', clips: [{ start: 0, duration: 5, animation: 2 }] },
  ];
  t.animations = {
    1: {
      fps: 1,
      channels: [
        {
          property: 'position',
          samples: [
            [0, 0, 0],
            [0, 0, 2],
          ],
        },
        { property: 'euler', samples: [[0, 0, 0]] },
      ],
    },
    2: {
      fps: 1,
      channels: [
        { property: 'm_Color.r', samples: [[0.5]] },
        { property: 'm_Intensity', samples: [[20]] },
      ],
    },
  };
  const at = createLighting(t, stage([]), {});
  const spot = at(0.5).realLights[0];
  close(spot.direction, [1, 0, 0]);
  close(spot.position, [2, 2, 3]);
  close(spot.color, [0.21404114, 1, 1]);
  assert.equal(spot.intensity, 20);
  assert.equal(spot.angle, 45);
  assert.equal(spot.innerAngle, 30);
});

test('audience animation uses clip time and the stage beat clock across seeks', () => {
  const t = empty();
  t.equipment.push({
    ids: [240],
    clips: [
      { start: 0, duration: 1, animationIndex: 0, curves: {}, mainColor: [0.25, 0.5, 1], bpm: 90, beat: 1 },
      {
        start: 1,
        duration: 2,
        animationIndex: 8,
        curves: {},
        mainColor: [1, 0.2, 0],
        clipIn: 0.25,
        speed: 2,
        bpm: 120,
        beat: 2,
        beatOffset: 1,
      },
    ],
  });
  const at = createLighting(t, { lights: [], audience: { id: 240, multiplyColor: [0.2, 0.2, 0.2] } }, {});
  close(at(0.5).audience, [0.25, 0.5, 1, 0, 0.5]);
  close(at(1).audience, [1, 0.2, 0, 8, 0.5]);
  close(at(1.75).audience, [1, 0.2, 0, 8, 1.5]);
  close(at(3).audience, [0.2, 0.2, 0.2]);
  close(at(0.5).audience, [0.25, 0.5, 1, 0, 0.5]);
});

test('laser fan uses a full angle, local roll and millimetre radius only during its clip', () => {
  const t = empty();
  t.equipment.push({
    ids: [208],
    clips: [
      {
        start: 1,
        duration: 2,
        laserType: 0,
        laserCount: 3,
        laserLength: 30,
        laserRadius: 25,
        curves: { v3: curve(60), intensity: curve(2), colorG: curve(0.3) },
      },
    ],
  });
  const rig = { lights: [], lasers: stage([208, 209]).lights };
  const at = createLighting(t, rig, {});
  assert.deepEqual(at(0).beams, []);
  const rays = at(1).beams;
  assert.equal(rays.length, 3);
  const both = createLighting(t, { ...rig, lights: stage([11, 11, 12]).lights }, {});
  assert.deepEqual(both(1, undefined, { beams: false }).beams, rays);
  assert.deepEqual(both(1, undefined, { lasers: false }).beams.map((b) => b.id), [11, 11, 12]);
  assert.deepEqual(both(1, undefined, { lasers: false, beams: false }).beams, []);
  close(rays[0].direction, [-0.5, Math.sqrt(0.75), 0]);
  close(rays[1].direction, [0, 1, 0]);
  close(rays[2].direction, [0.5, Math.sqrt(0.75), 0]);
  close(rays[0].color, [1, 0.3, 1]);
  assert.equal(rays[0].length, 30);
  assert.equal(rays[0].radius, 0.025);
  assert.equal(rays[0].intensity, 2);
  assert.deepEqual(at(3).beams, []);
  t.equipment[0].clips[0].curves.v2 = curve(0.25);
  close(createLighting(t, rig, {})(2).beams[2].direction, [0, Math.sqrt(0.75), -0.5]);
});

test('laser cone distributes rays around its axis and gates them in reverse order', () => {
  const t = empty();
  t.equipment.push({
    ids: [209],
    clips: [
      {
        start: 0,
        duration: 5,
        laserType: 1,
        laserCount: 4,
        laserLength: 20,
        lightType: 2,
        lightOnTime: 1,
        lightOffTime: 0.25,
        lightDelay: 0.125,
        curves: { v3: curve(60) },
      },
    ],
  });
  const at = createLighting(t, { lights: [], lasers: stage([209]).lights }, {});
  assert.equal(at(0.1).beams.length, 0);
  assert.equal(at(0.25).beams.length, 1);
  close(at(0.25).beams[0].direction, [0, Math.sqrt(0.75), 0.5]);
  const full = at(0.7).beams;
  assert.equal(full.length, 4);
  close(full[0].direction, [0.5, Math.sqrt(0.75), 0]);
  close(full[2].direction, [-0.5, Math.sqrt(0.75), 0]);
  assert.equal(at(1.5).beams.length, 2);
  assert.deepEqual(at(1.95).beams, full);
});

test('effect switches leave the authored volume, other effects and cached defaults untouched', () => {
  const source = createLighting(empty(), stage([]), {
    bloomIntensity: 5, fNumber: 3, rimColor: [1, 1, 0, 1], rimAdditive: 0, vignetteIntensity: 0.3,
    paraffin: [{ type: 1, size: [1, 1], color0: [1, 1, 1, 1], color1: [1, 0, 0, 1], center: [0, 1] }],
  })(1).lighting;
  const original = structuredClone(source);
  assert.deepEqual(applyEffects(source, { bloom: false }), { ...original, bloomIntensity: 0 });
  assert.deepEqual(applyEffects(source, { dof: false }), { ...original, fNumber: 0 });
  assert.deepEqual(applyEffects(source, { flare: false }), { ...original, paraffin: [] });
  assert.deepEqual(applyEffects(source, { vignette: false }), { ...original, vignetteIntensity: 0 });
  assert.deepEqual(applyEffects(source, { rim: false }), { ...original, rimColor: [0, 0, 0, 1], rimAdditive: 1 });
  assert.deepEqual(applyEffects(source, {}), original);
  assert.deepEqual(source, original);
});
