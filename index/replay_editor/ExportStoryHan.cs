using System;
using System.Collections.Generic;
using System.IO;
using TMPro;
using UnityEditor;
using UnityEngine;
using UnityEngine.TextCore.LowLevel;

// Copied to a temporary editor project by index.replay_translation_glyphs.
public static class ExportStoryHan
{
    [Serializable]
    class GlyphRow
    {
        public uint code;
        public int page, x, y, width, height;
        public float metricWidth, metricHeight, bearingX, bearingY, advance;
    }

    [Serializable]
    class Sheet
    {
        public string name, style, renderMode;
        public int pointSize, padding, width, height, count;
        public float scale, gradientScale, ascent, descent, lineHeight, capLine, meanLine, baseline;
        public List<GlyphRow> glyphs = new List<GlyphRow>();
        public List<uint> missing = new List<uint>();
    }

    public static void Run()
    {
        string work = Path.GetFullPath(Path.Combine(Application.dataPath, "..", ".."));
        var codes = Array.ConvertAll(File.ReadAllLines(Path.Combine(work, "codes.txt")), uint.Parse);
        var source = AssetDatabase.LoadAssetAtPath<Font>("Assets/Story.otf")
            ?? AssetDatabase.LoadAssetAtPath<Font>("Assets/Story.ttf");
        if (!source) throw new InvalidDataException("Cannot load source font");

        var font = TMP_FontAsset.CreateFontAsset(source, 90, 16, GlyphRenderMode.SDFAA, 1024, 1024,
                                                AtlasPopulationMode.Dynamic, true);
        if (!font) throw new InvalidDataException("Cannot create TMP font");
        var face = font.faceInfo;
        var sheet = new Sheet {
            name = face.familyName, style = face.styleName, pointSize = face.pointSize,
            scale = face.scale, gradientScale = font.material.GetFloat("_GradientScale"), padding = font.atlasPadding,
            width = font.atlasWidth, height = font.atlasHeight, renderMode = font.atlasRenderMode.ToString(),
            ascent = face.ascentLine, descent = face.descentLine, lineHeight = face.lineHeight,
            capLine = face.capLine, meanLine = face.meanLine, baseline = face.baseline
        };

        // Insert in frequency order so loading a common phrase needs fewer pages.
        // TMP's bulk packing can otherwise move uncommon glyphs to the front.
        foreach (uint code in codes) {
            font.TryAddCharacters(new[] {code}, false);
            if (!font.characterLookupTable.TryGetValue(code, out var character) || character.glyph == null) {
                sheet.missing.Add(code);
                continue;
            }
            var glyph = character.glyph;
            if (glyph.scale != 1 || character.scale != 1) throw new InvalidDataException("Character scale mismatch");
            var r = glyph.glyphRect;
            var m = glyph.metrics;
            sheet.glyphs.Add(new GlyphRow {
                code = code, page = glyph.atlasIndex,
                x = r.x, y = sheet.height - r.y - r.height, width = r.width, height = r.height,
                metricWidth = m.width, metricHeight = m.height, bearingX = m.horizontalBearingX,
                bearingY = m.horizontalBearingY, advance = m.horizontalAdvance
            });
        }
        sheet.count = font.atlasTextureCount;
        for (int i = 0; i < sheet.count; ++i) {
            var texture = font.atlasTextures[i];
            if (texture.format != TextureFormat.Alpha8 || texture.width != sheet.width || texture.height != sheet.height)
                throw new InvalidDataException("Invalid TMP atlas " + i);
            File.WriteAllBytes(Path.Combine(work, i + ".a8"), texture.GetRawTextureData());
        }
        File.WriteAllText(Path.Combine(work, "metrics.json"), JsonUtility.ToJson(sheet));
    }
}
