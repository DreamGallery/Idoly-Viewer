#ifndef REPLAY_ROOM_FOG
#define REPLAY_ROOM_FOG
float4 _RoomFogParams, _RoomHaze, _RoomMist, _MistSphere;

// Integrate the quadratic density from the entry point to the nearer of
// the surface and the sphere exit. Sky rays have no distance fog.
float3 roomFog(float3 surface, float3 ray, bool sky) {
    if (_RoomFogParams.x <= 0 && _RoomFogParams.y <= 0) return surface;
    float distance = length(ray);
    float haze = sky ? 0 : 1 - exp(-distance * _RoomFogParams.x);
    float mist = 0;
    if (_RoomFogParams.y > 0) {
        float3 origin = (_WorldSpaceCameraPos.xyz - _MistSphere.xyz) / _MistSphere.w;
        float b = dot(origin, ray / max(distance, 1e-5));
        float c = dot(origin, origin) - 1;
        float halfChord = sqrt(max(0, b*b - c));
        float start = max(0, -b - halfChord);
        float end = min(distance / _MistSphere.w, -b + halfChord);
        float integral = c + b * (start + end) + (start*start + start*end + end*end) / 3;
        mist = saturate(-.75 * max(0, end - start) * integral);
    }
    float amount = max(min(haze, _RoomHaze.w), mist * _RoomMist.w);
    return lerp(surface, haze * _RoomHaze.rgb + mist * _RoomMist.rgb, amount);
}
#endif
