Shader "Replay/Composite" {
 Properties { _MainTex("Source",2D)="black" {} }
 SubShader {
  Cull Off ZWrite Off ZTest Always
  CGINCLUDE
  #include "UnityCG.cginc"
  sampler2D _MainTex, _BloomTex;
  float4 _MainTex_TexelSize, _FlareSettings[4], _Color0[4], _Color1[4], _Fade, _Filter, _Adjust;
  float _FlareType[4], _FlareCount;
  float _Threshold, _Strength, _Radius, _Saturation, _ModelRadius;
  float4 _Tone, _Vignette, _EdgeTint, _Balance;
  float4 _Grade, _SplitShadows, _SplitHighlights, _Highlights;
  static const float3 LumaWeights=float3(.2126729,.7151522,.0721750);
  float3 softTint(float3 c,float3 tint) {
      float3 amount=2*tint-1;
      return c+amount*lerp(c*(1-c),sqrt(c)-c,step(0,amount));
  }
  // Neutral response in linear RGB, normalised at white level 5.3.
  float3 displayNeutral(float3 rgb) {
      float3 x = clamp(rgb,0,435.18) * 1.31338;
      return 1.31338*((.2*x*x+.0696*x+.00544)/(.2*x*x+.29*x+.0816) - 1.0/15.0);
  }
  float3 corners(float2 uv,float radius) {
      float2 a=radius*_MainTex_TexelSize.xy;
      float2 b=float2(a.x,-a.y);
      return .25*(tex2D(_MainTex,uv-a).rgb+tex2D(_MainTex,uv+a).rgb+
                  tex2D(_MainTex,uv-b).rgb+tex2D(_MainTex,uv+b).rgb);
  }
  float4 prefilter(v2f_img i) : SV_Target {
      float3 c=min(corners(i.uv,1),65504);
      float p=max(c.r,max(c.g,c.b));
      return float4(c*max(0,p-_Threshold)/max(.0001,p),1);
  }
  float4 downsample(v2f_img i) : SV_Target { return float4(corners(i.uv,1),1); }
  float4 modelDownsample(v2f_img i) : SV_Target { return float4(corners(i.uv,_ModelRadius),1); }
  float4 upsample(v2f_img i) : SV_Target {
      return float4(corners(i.uv,_Radius)+tex2D(_BloomTex,i.uv).rgb,1);
  }
  float4 combine(v2f_img i) : SV_Target {
      float3 scene=tex2D(_MainTex,i.uv).rgb;
      if (_Adjust.z > 0) {
          float2 radial = i.uv * 2 - 1;
          float2 delta = radial * (dot(radial,radial) * _Adjust.z / 6);
          scene.g = tex2D(_MainTex,i.uv - delta).g;
          scene.b = tex2D(_MainTex,i.uv - 2*delta).b;
      }
      float3 tint=0;
      [unroll] for(int k=0;k<4;k++) {
          if(k>=_FlareCount) break;
          float4 settings=_FlareSettings[k];
          float kind=_FlareType[k];
          if(kind==4) {
              // Outside distance to the inset rounded rectangle. Its centre
              // is transparent, including when the two extents differ.
              float radius=settings.x;
              float2 q=abs(i.uv*2-1)-settings.zw+radius;
              float edge=max(0,length(max(q,0))+min(0,max(q.x,q.y))-radius);
              tint+=edge*max(1,edge*_Color0[k].rgb);
          } else if(kind==3) {
              tint+=_Color0[k].rgb;
          } else {
              float d=saturate(length((i.uv-.5-settings.xy)*settings.zw));
              float a=kind==2?d:1-d;
              tint+=a*lerp(_Color1[k].rgb,_Color0[k].rgb,a);
          }
      }
      // The half-resolution sum has already passed through the upsample
      // filter. The final compositor reads it once with bilinear sampling.
      float3 bloom=tex2D(_BloomTex,i.uv).rgb;
      float3 c = scene+tint+bloom*_Strength;
      if (_Vignette.z > 0) {
          float2 r=abs(i.uv-_Vignette.xy)*_Vignette.z;
          float edge=pow(saturate(1-dot(r,r)),_Vignette.w);
          c *= lerp(_EdgeTint.rgb,1,edge);
      }
      c *= _Tone.y;
      if (_Balance.w == 0) {
          const float3x3 cone=float3x3(.390405,.549941,.00892632,
              .0708416,.963172,.00135775,.0231082,.128021,.936245);
          const float3x3 rgb=float3x3(2.85847,-1.62879,-.024891,
              -.210182,1.1582,.000324281,-.041812,-.118169,1.06867);
          c = mul(rgb,mul(cone,c)*_Balance.rgb);
      }
      if (_Tone.z != 0) {
          // A contrast of zero is the identity. Use the log exposure pivot
          // from Unity's HDR LUT and combine the log/exp pair analytically.
          const float pivot = 1.29671702;
          float3 value=max(0,c)*5.555556+.047996;
          float3 adjusted=value*pow(value/pivot,_Tone.z);
          c=max(0,(adjusted-.047996)*.18);
      }
      c = max(0,c*_Filter.rgb);
      if (_Tone.x > .5) {
          // Split toning blends in gamma space. The highlight wheel and
          // saturation that follow both operate in linear light.
          if (_Grade.z>.5) {
              float3 g=pow(c,1.0/2.2);
              float t=saturate(dot(saturate(g),LumaWeights)+_SplitShadows.w);
              g=softTint(g,lerp(.5,_SplitShadows.rgb,1-t));
              g=softTint(g,lerp(.5,_SplitHighlights.rgb,t));
              c=pow(max(0,g),2.2);
          }
          float h=smoothstep(_Grade.x,_Grade.y,dot(c,LumaWeights));
          c*=lerp(1,_Highlights.rgb,h);
      }
      if (_Adjust.y != 0 || _Adjust.x != 1) {
          float3 axis=float3(.57735027,.57735027,.57735027);
          c=c*_Adjust.x+cross(axis,c)*_Adjust.y+axis*dot(axis,c)*(1-_Adjust.x);
      }
      float y = dot(c,LumaWeights);
      c=max(0,c+(c-y)*_Saturation);
      if (_Tone.x>.5) c=displayNeutral(c);
      if (_Adjust.w>.5) c=lerp(saturate(c),_Fade.rgb,_Fade.a);
      return float4(c,1);
  }
  // The player's mobile final pass estimates the tangent from diagonal
  // luma samples in linear light. Reject a long filter across an edge if
  // it would take luminance outside the local range.
  float luminanceAt(float2 uv) {
      return dot(saturate(tex2D(_MainTex,uv).rgb),float3(.2126729,.7151522,.0721750));
  }
  float4 unfiltered(v2f_img i) : SV_Target {
      float3 scene=saturate(tex2D(_MainTex,i.uv).rgb);
      return float4(lerp(scene,_Fade.rgb,_Fade.a),1);
  }
  float4 fxaa(v2f_img i) : SV_Target {
      float2 p=_MainTex_TexelSize.xy;
      float2 q=float2(p.x,-p.y);
      float a=luminanceAt(i.uv-p), b=luminanceAt(i.uv+q);
      float c=luminanceAt(i.uv-q), d=luminanceAt(i.uv+p);
      float3 rgb=saturate(tex2D(_MainTex,i.uv).rgb);
      float center=dot(rgb,float3(.2126729,.7151522,.0721750));
      float2 edge=float2(c+d-a-b,a+c-b-d);
      // A zero tangent samples the centre four more times.
      if (all(edge==0)) return float4(lerp(rgb,_Fade.rgb,_Fade.a),1);
      float damp=max((a+b+c+d)/32,1.0/128);
      float2 span=p*clamp(edge/(min(abs(edge.x),abs(edge.y))+damp),-8,8);
      float3 inner=(saturate(tex2D(_MainTex,i.uv-span/6).rgb)
                   +saturate(tex2D(_MainTex,i.uv+span/6).rgb))*.5;
      float3 wide=inner*.5+(saturate(tex2D(_MainTex,i.uv-span*.5).rgb)
                            +saturate(tex2D(_MainTex,i.uv+span*.5).rgb))*.25;
      float y=dot(wide,float3(.2126729,.7151522,.0721750));
      float lo=min(center,min(min(a,b),min(c,d)));
      float hi=max(center,max(max(a,b),max(c,d)));
      float3 scene=y<lo||y>hi?inner:wide;
      return float4(lerp(scene,_Fade.rgb,_Fade.a),1);
  }
  ENDCG
  Pass {
   CGPROGRAM
   #pragma vertex vert_img
   #pragma fragment prefilter
   ENDCG
  }
  Pass {
   CGPROGRAM
   #pragma vertex vert_img
   #pragma fragment downsample
   ENDCG
  }
  Pass {
   CGPROGRAM
   #pragma vertex vert_img
   #pragma fragment upsample
   ENDCG
  }
  Pass {
   CGPROGRAM
   #pragma vertex vert_img
   #pragma fragment combine
   ENDCG
  }
  Pass {
   CGPROGRAM
   #pragma target 3.0
   #pragma vertex vert_img
   #pragma fragment fxaa
   ENDCG
  }
  Pass {
   CGPROGRAM
   #pragma vertex vert_img
   #pragma fragment unfiltered
   ENDCG
  }
  Pass {
   CGPROGRAM
   #pragma vertex vert_img
   #pragma fragment modelDownsample
   ENDCG
  }
 }
}
