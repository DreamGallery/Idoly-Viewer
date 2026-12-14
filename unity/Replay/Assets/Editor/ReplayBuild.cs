using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Rendering;
using UnityEngine.Rendering;
using UnityEditor.SceneManagement;
using UnityEditor.Build.Reporting;
using UnityEngine;
using System.IO;

public static class ReplayBuild
{
    public static void Build()
    {
        // Match the original player. Color textures decode on sample, and
        // transparent actor layers are blended in the linear framebuffer.
        PlayerSettings.colorSpace = ColorSpace.Linear;
        foreach(GraphicsTier tier in System.Enum.GetValues(typeof(GraphicsTier))) {
            var settings=EditorGraphicsSettings.GetTierSettings(NamedBuildTarget.WebGL,tier);
            settings.hdr=true;
            settings.hdrMode=CameraHDRMode.R11G11B10;
            EditorGraphicsSettings.SetTierSettings(NamedBuildTarget.WebGL,tier,settings);
        }
        var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
        RenderSettings.skybox = AssetDatabase.GetBuiltinExtraResource<Material>("Default-Skybox.mat");
        if (!RenderSettings.skybox || RenderSettings.skybox.shader.name != "Skybox/Procedural")
            throw new System.Exception("Missing built-in procedural skybox");
        var rig = new GameObject("Replay");
        var camera = rig.AddComponent<Camera>();
        camera.clearFlags = CameraClearFlags.SolidColor;
        camera.backgroundColor = Color.clear;
        camera.allowHDR = true;
        camera.nearClipPlane = .01f;
        rig.AddComponent<Replay>();
        const string path = "Assets/Preview.unity";
        EditorSceneManager.SaveScene(scene, path);
        PlayerSettings.WebGL.compressionFormat = WebGLCompressionFormat.Disabled;
        PlayerSettings.WebGL.dataCaching = false;
        // Audio and animation clocks live in the host page, even when a
        // different frame or control has focus. Visibility is managed there.
        PlayerSettings.runInBackground = true;
        PlayerSettings.productName = "Replay";
        PlayerSettings.companyName = "Viewer";
        PlayerSettings.SetIl2CppCompilerConfiguration(BuildTargetGroup.WebGL, Il2CppCompilerConfiguration.Release);
        string target = Path.GetFullPath(Path.Combine(Application.dataPath, "../../../.local/replay/Replay"));
        var result = BuildPipeline.BuildPlayer(new[] {path}, target, BuildTarget.WebGL, BuildOptions.None);
        if (result.summary.result != BuildResult.Succeeded) throw new System.Exception("WebGL build failed");
        string output = Path.GetFullPath(Path.Combine(target, "../Build"));
        Directory.CreateDirectory(output);
        foreach (var file in Directory.GetFiles(Path.Combine(target, "Build"), "Replay.*"))
            File.Copy(file, Path.Combine(output, Path.GetFileName(file)), true);
    }
}
