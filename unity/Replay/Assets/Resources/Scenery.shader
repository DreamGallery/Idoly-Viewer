Shader "Replay/Scenery" {
 Properties { _MainTex("Scene", 2D) = "white" {} }
 SubShader {
  Tags { "Queue"="Background" }
  Pass {
   ZWrite Off ZTest Always Cull Off
   CGPROGRAM
   #pragma vertex vert
   #pragma fragment frag
   #include "UnityCG.cginc"
   sampler2D _MainTex;
   float4 _Layout;
   float _Angle, _Studio, _GridWhite;
   struct V { float4 p : SV_POSITION; float2 uv : TEXCOORD0; float2 ray : TEXCOORD1; };
   V vert(appdata_base v) {
     V o;
     o.p = float4(v.vertex.xy * 2,0,1);
     o.ray = o.p.xy / abs(float2(unity_CameraProjection._m00, unity_CameraProjection._m11));
     float2 uv = v.vertex.xy - _Layout.xy;
     float s=sin(_Angle), c=cos(_Angle);
     o.uv = mul(float2x2(c,s,-s,c),uv) / _Layout.zw + .5;
     return o;
   }
   // Pixel coverage for a projected square grid. Suppress frequencies above
   // Nyquist instead of letting distant floor lines shimmer during zooms.
   float lattice(float2 uvGrid, float width) {
     float2 footprint = max(fwidth(uvGrid), .0001);
     float2 dist = abs(frac(uvGrid + .5) - .5) / footprint;
     float2 coverage = (1 - smoothstep(width - .55, width + .55, dist)) * (1 - smoothstep(.2,.5,footprint));
     return max(coverage.x,coverage.y);
   }
   float3 studio(float2 ray, float glow) {
     // Intersect the camera ray with a fixed room, so orbiting and rolling
     // the camera reveal the other walls while the shadow stays at the feet.
     float3 eye = _WorldSpaceCameraPos;
     // Scenery is attached to the camera with identity local rotation.
     // Its local forward is +Z on every graphics backend.
     float3 dir = mul((float3x3)unity_ObjectToWorld,float3(ray,1));
     float3 side = step(0,dir);
     float3 bounds = lerp(float3(-3.5,0,-3.5),float3(3.5,4,3.5),side);
     float3 travel = abs(bounds-eye) / max(abs(dir),.00001);
     float wall = min(travel.x,travel.z);
     float distance = min(wall,travel.y);
     float3 hit = eye+distance*dir;
     float2 floorPos = hit.xz;
     float floorMask = (1-side.y)*step(travel.y,wall);
     float2 tile = (travel.y<=wall ? hit.xz : float2(travel.x<travel.z?hit.z:hit.x,hit.y)) / .25;
     float grid = .68*lattice(tile,.62) + .32*lattice(tile*.25,.95);
     float3 sky = lerp(float3(218,230,244),float3(250,253,255),glow);
     float3 floorColor = lerp(float3(208,223,240),float3(238,245,253),saturate(distance/6.5));
     float3 color = lerp(sky,floorColor,floorMask);
     color -= float3(49,39,25)*grid*lerp(.60-.29*glow,.90,floorMask);
     float2 feet = floorPos / float2(.36,.24);
     color -= float3(48,43,35)*exp(-dot(feet,feet)*1.65)*floorMask;
     return GammaToLinearSpace(color*(_GridWhite/255));
   }
   half4 frag(V i) : SV_Target {
     if (_Studio > .5) {
       float2 center = (i.uv - float2(.5,.57))*float2(2,1.6);
       float glow = saturate(1-dot(center,center));
       if (_Studio > 1.5) return half4(studio(i.ray,glow),1);
       return half4(GammaToLinearSpace((float3(230,235,242) + glow*float3(21,17,13))/255),1);
     }
     return half4(tex2D(_MainTex,i.uv).rgb,1);
   }
   ENDCG
  }
 }
}
