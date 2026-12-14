using System;
using System.Collections;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Experimental.Rendering;

public partial class Replay
{
    [Serializable] class EnvironmentReflection
    {
        public int size;
        public float intensity;
        public string pixels;
    }

    readonly Dictionary<string,string> skyModes = new Dictionary<string,string>();
    string requestedSet, currentSet;
    GameObject setRoot;
    bool setLoading, discardSet;
    readonly List<UnityEngine.Object> setAssets = new List<UnityEngine.Object>();
    readonly HashSet<string> setMaps = new HashSet<string>();

    // A room can own hundreds of full mip chains. Keep just one 3D set,
    // including a live stage, and finish its uploads before reusing map keys.
    void SelectSet(string name)
    {
        if (episode) { SelectEpisodeRoom(name); return; }
        requestedSet = name;
        // Once queued uploads have been skipped the partial set cannot be
        // reused, even if a second seek immediately returns to this room.
        if (setLoading && currentSet != name) discardSet = true;
        if (!setLoading && currentSet != name) StartCoroutine(SwitchSet());
    }

    IEnumerator SwitchSet()
    {
        setLoading = true;
        while (requestedSet != currentSet) {
            if (currentSet != null) ReleaseSet();
            currentSet = requestedSet;
            discardSet = false;
            if (currentSet != null) yield return PrepareSet(currentSet);
            if (discardSet) {
                ReleaseSet();
                currentSet = null;
            }
        }
        setLoading = false;
    }

    void ReleaseSet()
    {
        if (concertFolders.ContainsKey(currentSet)) ReleaseLiveEffects();
        if (setRoot) {
            hinges.RemoveAll(door => door.scene == setRoot);
            setRoot.SetActive(false);
            Destroy(setRoot);
            setRoot = null;
        }
        sets.Remove(currentSet);
        skyModes.Remove(currentSet);
        fillLights.Remove(currentSet);
        failedSets.Remove(currentSet);
        incompleteScenes.Remove(currentSet);
        lastView = null;
        foreach (var asset in setAssets) {
            if (asset is Material mat) failedMaterials.Remove(mat);
            Destroy(asset);
        }
        setAssets.Clear();
        foreach (var key in setMaps) {
            if (maps.TryGetValue(key, out var texture)) Destroy(texture);
            maps.Remove(key);
        }
        setMaps.Clear();
    }

    Cubemap[] LoadEnvironmentCubes(EnvironmentReflection[] records)
    {
        if (records == null) return Array.Empty<Cubemap>();
        var result = new Cubemap[records.Length];
        for (int i = 0; i < records.Length; i++) {
            var probe = records[i];
            int size = probe?.size ?? 0;
            if (size < 1 || size > 512 || !Mathf.IsPowerOfTwo(size) || probe.pixels == null) {
                missing = true;
                continue;
            }
            // Six faces, all mip levels, four bytes per texel.
            int bytes = 0;
            for (int n = size; n > 0; n >>= 1) bytes += 6 * n * n * 4;
            byte[] rgba;
            try {
                rgba = Convert.FromBase64String(probe.pixels);
            } catch (FormatException) {
                missing = true;
                continue;
            }
            probe.pixels = null;
            if (rgba.Length != bytes) {
                missing = true;
                continue;
            }
            // The RGBA32 Cubemap overload samples raw bytes on WebGL. Decode
            // sRGB before filtering, leaving the RGBM multiplier in alpha linear.
            var cube = new Cubemap(size, GraphicsFormat.R8G8B8A8_SRGB, TextureCreationFlags.MipChain) {
                filterMode = FilterMode.Trilinear, wrapMode = TextureWrapMode.Clamp
            };
            setAssets.Add(cube);
            int offset = 0;
            for (int face = 0; face < 6; face++) {
                for (int mip = 0; mip < cube.mipmapCount; mip++) {
                    int width = size >> mip;
                    cube.SetPixelData<byte>(rgba, mip, (CubemapFace)face, offset);
                    offset += width * width * 4;
                }
            }
            cube.Apply(false, true);
            result[i] = cube;
        }
        return result;
    }

    void SetEnvironmentCube(Material mat, int index, EnvironmentReflection[] records, Cubemap[] cubes, bool concert)
    {
        // Zero is reserved for legacy scenes and batches outside baked probes.
        int i = index - 1;
        if (i < 0 || i >= cubes.Length || !cubes[i]) {
            missing = true;
            return;
        }
        mat.SetTexture("_RoomCube", cubes[i]);
        // The bundle stores probe intensity but not unity_SpecCube0_HDR.
        // Calibrate the room range from mobile captures separately from stages.
        float range = concert ? 6f : 5.63f;
        mat.SetFloat("_RoomProbeScale", Mathf.Pow(range, 2.2f) * records[i].intensity);
    }
}
