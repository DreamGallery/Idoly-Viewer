Shader "Replay/Hair" {
 Properties {
   [HideInInspector] _MultiplyColor("Actor tint", Color) = (1,1,1,1)
   _BaseMap("Base", 2D) = "white" {}
   _ShadeMap("Shade", 2D) = "white" {}
   _DefMap("Definition", 2D) = "gray" {}
   _ReflectionSphereMap("Eye reflections", 2D) = "black" {}
   _LayerMap("Layers", 2D) = "black" {}
   _EmissionMap("Emission", 2D) = "black" {}
   _Cull("Culling", Float) = 2
   _Dst("Destination", Float) = 0
   _ZWrite("Depth write", Float) = 1
   [HideInInspector] _ColorMask("Color write mask", Float) = 15
   _StencilRef("Stencil reference", Float) = 0
   _StencilComp("Stencil compare", Float) = 8
   _StencilPass("Stencil write", Float) = 0
 }
 SubShader {
  UsePass "Replay/Actor/SURFACE"
  // Keep the foremost strand where the eye or brow has written the stencil.
  Pass {
   Stencil { Ref 32 Comp Less }
   ColorMask 0
   ZWrite On
   // WebGL can round the two passes differently. Bias only the temporary
   // depth away from the camera, leaving the visible strand at its true depth.
   Offset 0, 4
   CGPROGRAM
   #pragma target 3.0
   #pragma vertex actorVertex
   #pragma fragment depth
   #include "ActorLighting.cginc"
   // CoverZPrePass selects the front strand even during a fade.
   // The following color pass applies the actor coverage mask.
   float4 depth(ActorVertex i) : SV_Target { return 0; }
   ENDCG
  }
  Pass {
   Stencil { Ref 32 Comp Less }
   Blend One OneMinusSrcAlpha
   ZTest LEqual
   ZWrite On
   CGPROGRAM
   #pragma target 3.0
   #pragma vertex actorVertex
   #pragma multi_compile __ REPLAY_ACTOR_SHADOWS
   #pragma multi_compile __ CONCERT_LIGHTS
   #pragma fragment cover
   #include "ActorLighting.cginc"
   float4 cover(ActorVertex i) : SV_Target { return surface(i,true,1); }
   ENDCG
  }
  UsePass "Replay/Actor/ACTORDEPTH"
 }
}
