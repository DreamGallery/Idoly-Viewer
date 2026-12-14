using System;
using System.Collections;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Networking;
using UnityEngine.Rendering;

public partial class Replay
{
    [Serializable] class LiveBeam {
        public int id;
        public float[] direction, color;
        public float intensity, angle, length, radius;
    }
    [Serializable] class LivePivot { public float[] position; }
    [Serializable] class LiveFixture {
        public int id;
        public float[] position, direction;
        public LivePivot vertical;
        public float spotAngle, coneRadiusStart, fallOffStart, fallOffEnd;
    }
    [Serializable] class LiveCrowdSettings { public int animationIndex, count; public float speed; }
    [Serializable] class LiveRig {
        public LiveFixture[] lights, lasers;
        public LiveCrowdSettings audience;
    }
    [Serializable] class LiveSeat {
        public float[] position;
        public float delay, intensity;
        public long flags;
    }
    [Serializable] class LiveStickClip { public int start, end, fps; }
    [Serializable] class LiveStickMotion { public int width, height; public string pixels; }
    [Serializable] class LiveSeats {
        public LiveSeat[] seats;
        public LiveStickClip[] animations;
        public LiveStickMotion motion;
    }

    LiveFixture[] liveFixtures = Array.Empty<LiveFixture>();
    readonly Dictionary<int, LiveFixture> liveLasers = new Dictionary<int, LiveFixture>();
    readonly List<Vector3> livePoints = new List<Vector3>();
    readonly List<Vector3> liveNormals = new List<Vector3>();
    readonly List<Vector2> liveCoords = new List<Vector2>();
    readonly List<Color> liveColors = new List<Color>();
    readonly List<int> liveIndices = new List<int>();
    GameObject liveRoot;
    Mesh liveCones, liveSticks;
    Material liveConeMaterial, liveStickMaterial;
    Texture2D liveStickMotion;
    Vector4[] liveStickClips;
    int defaultStickClip;
    MeshRenderer liveConeRenderer, liveStickRenderer;
    int liveLoad;

    MeshRenderer LiveBatch(string name, Mesh mesh, Material material) {
        var go = new GameObject(name) { layer = 8 };
        go.transform.SetParent(liveRoot.transform, false);
        go.AddComponent<MeshFilter>().sharedMesh = mesh;
        var renderer = go.AddComponent<MeshRenderer>();
        renderer.sharedMaterial = material;
        renderer.shadowCastingMode = ShadowCastingMode.Off;
        renderer.receiveShadows = false;
        renderer.enabled = false;
        return renderer;
    }

    IEnumerator LoadLiveEffects(GameObject stage, string path) {
        int generation = liveLoad;
        LiveRig rig;
        using (var request = UnityWebRequest.Get(path + "equipment.json")) {
            yield return SendAsset(request);
            if (!stage || generation != liveLoad) yield break;
            if (request.result != UnityWebRequest.Result.Success) {
                if (episode) missing = true;
                Debug.LogWarning("Live stage equipment unavailable");
                yield break;
            }
            rig = JsonUtility.FromJson<LiveRig>(request.downloadHandler.text);
        }
        if (rig == null) yield break;
        liveRoot = new GameObject("Live effects") { layer = 8 };
        liveRoot.transform.SetParent(stage.transform, false);
        liveFixtures = rig.lights ?? Array.Empty<LiveFixture>();
        foreach (var lamp in rig.lasers ?? Array.Empty<LiveFixture>()) liveLasers[lamp.id] = lamp;
        liveCones = new Mesh { name = "Stage beams" };
        liveCones.MarkDynamic();
        liveConeMaterial = new Material(Resources.Load<Shader>("LiveBeam"));
        liveConeRenderer = LiveBatch("Beams", liveCones, liveConeMaterial);
        if (rig.audience == null || rig.audience.count == 0 || (episode && !episodeAudience)) yield break;
        using (var request = UnityWebRequest.Get(path + "audience.json")) {
            yield return SendAsset(request);
            if (!stage || generation != liveLoad) yield break;
            if (request.result != UnityWebRequest.Result.Success) {
                if (episode) missing = true;
                Debug.LogWarning("Live stage audience unavailable");
                yield break;
            }
            BuildLiveSticks(JsonUtility.FromJson<LiveSeats>(request.downloadHandler.text), rig.audience);
        }
    }

    void BuildLiveSticks(LiveSeats audience, LiveCrowdSettings settings) {
        var motion = audience?.motion;
        if (motion == null || motion.width != 64 || motion.height < 1 || motion.height > 4096 ||
            audience.seats == null || audience.animations == null || settings.animationIndex < 0 ||
            settings.animationIndex >= audience.animations.Length) return;
        var pixels = Convert.FromBase64String(motion.pixels);
        if (pixels.Length != motion.width * motion.height * 8) return;
        defaultStickClip = settings.animationIndex;
        liveStickClips = new Vector4[audience.animations.Length];
        for (int i = 0; i < liveStickClips.Length; ++i) {
            var clip = audience.animations[i];
            if (clip.start < 0 || clip.end >= motion.height || clip.end < clip.start) return;
            liveStickClips[i] = new Vector4(clip.start, clip.end - clip.start + 1,
                                            clip.fps * settings.speed, 1f / motion.height);
        }
        liveStickMotion = new Texture2D(motion.width, motion.height, TextureFormat.RGBAHalf, false, true) {
            filterMode = FilterMode.Point, wrapMode = TextureWrapMode.Clamp
        };
        liveStickMotion.LoadRawTextureData(pixels);
        liveStickMotion.Apply(false, true);
        // Seat coordinates are already in stage space. The controller transform
        // is a reference point, not an offset to be added to every spectator.
        var points = new List<Vector3>();
        var coords = new List<Vector4>();
        var triangles = new List<int>();
        foreach (var seat in audience.seats) {
            if (seat.position?.Length != 3) continue;
            int variant = (int)(seat.flags & 3);
            // The first two variants have one raised stick, the others two.
            for (int hand = variant < 2 ? 1 : 0; hand < 2; hand++) {
                int vertex = points.Count;
                for (int i = 0; i < 4; ++i) {
                    points.Add(Vec(seat.position));
                    coords.Add(new Vector4(variant * 16 + hand * 8, i, seat.delay, seat.intensity));
                }
                triangles.Add(vertex); triangles.Add(vertex + 1); triangles.Add(vertex + 2);
                triangles.Add(vertex + 2); triangles.Add(vertex + 1); triangles.Add(vertex + 3);
            }
        }
        liveSticks = new Mesh { name = "Audience light sticks" };
        if (points.Count > 65535) liveSticks.indexFormat = IndexFormat.UInt32;
        liveSticks.SetVertices(points);
        liveSticks.SetUVs(0, coords);
        liveSticks.SetTriangles(triangles, 0);
        var bounds = liveSticks.bounds;
        bounds.Expand(5);
        liveSticks.bounds = bounds;
        liveSticks.UploadMeshData(true);
        liveStickMaterial = new Material(Resources.Load<Shader>("LiveAudience"));
        liveStickMaterial.SetTexture("_Motion", liveStickMotion);
        liveStickRenderer = LiveBatch("Audience", liveSticks, liveStickMaterial);
    }

    const int LiveSides = 16;
    void LiveVertex(Vector3 position, Vector3 normal, Color color, float u, float v) {
        livePoints.Add(position);
        liveNormals.Add(normal);
        liveCoords.Add(new Vector2(u, v));
        liveColors.Add(color);
    }

    void LiveQuad(int a, int b, int c, int d) {
        liveIndices.Add(a); liveIndices.Add(b); liveIndices.Add(c);
        liveIndices.Add(c); liveIndices.Add(b); liveIndices.Add(d);
    }

    void AppendLiveBeam(LiveBeam beam, int index) {
        if (beam == null || !(beam.intensity > 0) || beam.color == null || beam.color.Length < 3) return;
        // The timeline emits a beam for every fixture in equipment order,
        // then any active laser rays. Several lamps can share a channel
        // (e.g. three separate pivots on channel 221 of the circular stage).
        bool laser = liveLasers.TryGetValue(beam.id, out var lamp);
        if (!laser && index < liveFixtures.Length) lamp = liveFixtures[index];
        if (lamp == null || lamp.id != beam.id || lamp.position?.Length != 3) return;
        var rest = Vec(lamp.direction);
        var axis = beam.direction?.Length == 3 ? Vec(beam.direction).normalized : rest;
        if (axis.sqrMagnitude < .5f) axis = rest;
        var start = Vec(lamp.position);
        if (lamp.vertical?.position?.Length == 3) {
            var pivot = Vec(lamp.vertical.position);
            start = pivot + Quaternion.FromToRotation(rest, axis) * (start - pivot);
        }
        float length = laser && beam.length > 0 ? beam.length : lamp.fallOffEnd > 0 ? lamp.fallOffEnd : 35f;
        float angle = beam.angle > 0 ? beam.angle : lamp.spotAngle;
        float radius = laser ? (beam.radius > 0 ? beam.radius : .014f) : Mathf.Max(.02f, lamp.coneRadiusStart);
        float endRadius = radius + length * Mathf.Tan(Mathf.Clamp(laser ? .04f : angle, .01f, 100f) * Mathf.Deg2Rad * .5f);
        var end = start + axis * length;
        Vector3 x = Vector3.Cross(axis, Mathf.Abs(axis.y) < .95f ? Vector3.up : Vector3.right).normalized;
        Vector3 y = Vector3.Cross(axis, x);
        var rgb = new Color(beam.color[0], beam.color[1], beam.color[2], 1) * beam.intensity;
        var scatter = rgb * (laser ? .8f : .065f);
        int first = livePoints.Count;
        for (int i = 0; i < LiveSides; ++i) {
            float phase = 2 * Mathf.PI * i / LiveSides;
            var radial = x * Mathf.Cos(phase) + y * Mathf.Sin(phase);
            LiveVertex(start + radial * radius, radial, scatter, 0, lamp.fallOffStart / length);
            LiveVertex(end + radial * endRadius, radial, scatter, 1, lamp.fallOffStart / length);
            int a = first + 2 * i, b = first + 2 * ((i + 1) % LiveSides);
            LiveQuad(a, a + 1, b, b + 1);
        }
        // Lens glow shares the beam draw call; its view-facing quad is expanded in the vertex shader.
        if (laser) return;
        first = livePoints.Count;
        for (int i = 0; i < 4; ++i)
            LiveVertex(start, axis, rgb, 2 + (i & 1), i >> 1);
        LiveQuad(first, first + 1, first + 2, first + 3);
    }

    void DrawLiveEffects(LiveBeam[] beams, float[] audience, double time) {
        if (liveStickRenderer) {
            liveStickRenderer.enabled = audience != null && audience.Length >= 3;
            if (liveStickRenderer.enabled) {
                // Older clients pass RGB only. The timeline appends the selected
                // animation and the authored clock, independent of the render loop.
                int clip = audience.Length >= 5 ? Mathf.Max(0, (int)audience[3]) : defaultStickClip;
                liveStickMaterial.SetVector("_Clip", liveStickClips[clip % liveStickClips.Length]);
                liveStickMaterial.SetVector("_Tint", new Vector4(audience[0], audience[1], audience[2], 1));
                liveStickMaterial.SetFloat("_Seconds", audience.Length >= 5 ? audience[4] : (float)time);
            }
        }
        if (!liveConeRenderer) return;
        liveConeRenderer.enabled = false;
        if (beams == null || beams.Length == 0) return;
        livePoints.Clear(); liveNormals.Clear(); liveCoords.Clear(); liveColors.Clear(); liveIndices.Clear();
        for (int i = 0; i < beams.Length; ++i) AppendLiveBeam(beams[i], i);
        if (livePoints.Count == 0) return;
        liveCones.Clear(false);
        liveCones.SetVertices(livePoints);
        liveCones.SetNormals(liveNormals);
        liveCones.SetUVs(0, liveCoords);
        liveCones.SetColors(liveColors);
        liveCones.SetTriangles(liveIndices, 0);
        liveConeRenderer.enabled = true;
    }

    void ReleaseLiveEffects() {
        ++liveLoad;
        if (liveRoot) { liveRoot.SetActive(false); Destroy(liveRoot); }
        if (liveCones) Destroy(liveCones);
        if (liveSticks) Destroy(liveSticks);
        if (liveConeMaterial) Destroy(liveConeMaterial);
        if (liveStickMaterial) Destroy(liveStickMaterial);
        if (liveStickMotion) Destroy(liveStickMotion);
        liveRoot = null;
        liveCones = liveSticks = null;
        liveConeMaterial = liveStickMaterial = null;
        liveStickMotion = null;
        liveFixtures = Array.Empty<LiveFixture>();
        liveLasers.Clear();
        liveStickClips = null;
        liveConeRenderer = liveStickRenderer = null;
    }
}
