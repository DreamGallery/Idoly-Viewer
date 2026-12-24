Shader "Replay/Environment" {
 Properties {
   _ZWrite("Depth write",Float) = 1
   _Cull("Culling",Float) = 0
   _Dst("Destination",Float) = 0
   _BaseMap("Backdrop", 2D) = "white" {}
   _DefMap("Surface", 2D) = "black" {}
   _BumpMap("Tangent normal", 2D) = "bump" {}
   _LEDMap("LED mask",2D) = "white" {}
   _Baked("Lightmap", 2D) = "white" {}
   _RoomCube("Room reflection", Cube) = "black" {}
   _RoomProbeScale("Reflection range", Float) = 0
 }
 SubShader {
  Pass {
   Cull [_Cull]
   ZWrite [_ZWrite]
   Blend One [_Dst]
   CGPROGRAM
   #pragma target 3.0
   #pragma multi_compile_local __ LIVE_HALL
   #pragma vertex vert
   #pragma fragment frag
   #include "UnityCG.cginc"
   #include "../RoomFog.cginc"
   struct V {
      float4 pos : SV_POSITION;
      float4 uv : TEXCOORD0;
      float3 worldNormal : TEXCOORD1;
      float4 probe : TEXCOORD2;
      float4 worldTangent : TEXCOORD3;
      float3 toCamera : TEXCOORD4;
      #if LIVE_HALL
      float2 panel : TEXCOORD5;
      #endif
   };
   sampler2D _BaseMap, _Baked, _DefMap, _BumpMap;
   #if LIVE_HALL
   sampler2D _ConcertMonitor, _LEDMap;
   float _MonitorMode, _MonitorGain, _LEDScale;
   float3 _ConcertLight;
   #endif
   samplerCUBE _RoomCube;
   float _RoomProbeScale;
   float4 _BaseColor, _EmissionColor;
   float _Cutoff, _UseBaked, _Metallic, _Transparent;
   float _UseProbes, _UseBump, _Smoothness;
   float3 _Ambient, _SunDir, _SunColor, _FillDir, _FillColor;
   V vert(appdata_full v) {
      V o;
      o.pos = UnityObjectToClipPos(v.vertex);
      o.uv = float4(v.texcoord.xy,v.texcoord1.xy);
      // The exported scene batches are already in world space.
      o.worldNormal = v.normal;
      o.worldTangent = v.tangent;
      o.toCamera = _WorldSpaceCameraPos.xyz - v.vertex.xyz;
      o.probe = v.color;
      #if LIVE_HALL
      o.panel = v.texcoord2.xy;
      #endif
      return o;
   }
   float3 safeUnit(float3 v) {
      return v * rsqrt(max(dot(v,v),1e-8));
   }
   // Environment/Default and VertexMove use the same mobile GGX term.
   float3 directLight(float3 n, float3 view, float3 l, float3 diffuse, float3 specular, float roughness) {
      float3 h = safeUnit(view + l);
      float nh = saturate(dot(n,h));
      float lh = saturate(dot(l,h));
      float r2 = roughness * roughness;
      float d = nh * nh * (r2 - 1) + 1.00001;
      float ggx = r2 / (max(.1,lh*lh) * d*d * (4*roughness + 2));
      return saturate(dot(n,l)) * (diffuse + specular * clamp(ggx - 6.103515625e-5,0,100));
   }
   // The mobile LIGHTMAP_ON pass attenuates indirect specular by the
   // luminance of clamped baked irradiance before it is added to diffuse.
   float3 bakedReflection(float3 n, float3 view, float3 gi, float3 specular,
                          float metallic, float p, float roughness) {
      float mip = p * (1.7 - .7 * p) * 6;
      float4 encoded = texCUBElod(_RoomCube, float4(reflect(-view, n), mip));
      float3 radiance = encoded.rgb * (_RoomProbeScale * pow(max(0, encoded.a), 2.2));
      float attenuation = dot(saturate(gi), float3(.30, .59, .11));
      float grazing = saturate(1 - p + 1 - .96 * (1 - metallic));
      float f = 1 - saturate(dot(n, view));
      float3 fresnel = lerp(specular, grazing.xxx, f * f * f * f);
      return radiance * attenuation * fresnel / (1 + roughness * roughness);
   }
   float4 frag(V i) : SV_Target {
      float4 c = tex2D(_BaseMap,i.uv.xy);
      clip(c.a - _Cutoff);
      float4 def = tex2D(_DefMap,i.uv.xy);
      float4 lm = tex2D(_Baked,i.uv.zw);
      float3 gi = _UseBaked ? lm.rgb*34.49324*pow(lm.a,2.2) : _Ambient;
      float3 albedo = c.rgb*_BaseColor.rgb;
      float metallic = saturate(def.r*_Metallic);
      float3 diffuse = albedo * (.96 * (1-metallic));
      float3 lit = diffuse * gi;
      bool indirectSpecular = _UseBaked > .5 && _RoomProbeScale > 0;
      bool probes = _UseProbes > .5 && _UseBaked < .5;
      if (indirectSpecular || probes || any(_FillColor > 0)) {
         float3 n = i.worldNormal;
         if (_UseBump > .5) {
            float3 ts = tex2D(_BumpMap,i.uv.xy).xyz * 2 - 1;
            float3 tangent = i.worldTangent.xyz;
            float3 bitangent = cross(n,tangent) * (i.worldTangent.w > 0 ? 1 : -1);
            n = ts.x*tangent + ts.y*bitangent + ts.z*n;
         }
         n = safeUnit(n);
         float3 view = safeUnit(i.toCamera);
         float3 specular = lerp(float3(.04,.04,.04),albedo,metallic);
         float p = 1 - saturate(def.a*_Smoothness);
         float roughness = max(p*p,1.0/128);
         if (indirectSpecular)
            lit += bakedReflection(n,view,gi,specular,metallic,p,roughness);
         #if LIVE_HALL
         lit *= _ConcertLight;
         #endif
         if (probes) {
            // The mixed sun is already included in the lightmap. Only the
            // probe path evaluates it here, with visibility in the alpha channel.
            lit = i.probe.rgb * diffuse
                + _SunColor * i.probe.a * directLight(n,view,_SunDir,diffuse,specular,roughness);
         }
         lit += _FillColor * directLight(n,view,_FillDir,diffuse,specular,roughness);
      }
      float3 emission = max(0,def.g-(_Transparent>0?0:.02))*_EmissionColor.rgb;
      #if LIVE_HALL
      if (!indirectSpecular && !probes && !any(_FillColor > 0)) lit *= _ConcertLight;
      if (_MonitorMode>.5) {
         // CanvasMonitor occupies the top 432 rows in the 768 square atlas.
         float2 uv = _MonitorMode>1.5 ? i.panel : i.uv.xy;
         float2 video = float2(uv.x,(uv.y*768-335)/432);
         float3 feed = tex2D(_ConcertMonitor,video).rgb;
         if (_MonitorMode<1.5) feed *= tex2D(_LEDMap,uv*768*_LEDScale).rgb;
         emission = def.g * _EmissionColor.rgb * feed * _MonitorGain;
      }
      #endif
      float a=_Transparent>0 ? c.a*_BaseColor.a : 1;
      return float4(roomFog(lit+emission, -i.toCamera, false)*a,a);
   }
   ENDCG
  }
 }
}
