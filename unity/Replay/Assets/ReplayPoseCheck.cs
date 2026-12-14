#if UNITY_EDITOR
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEngine;

public partial class Replay
{
    [Serializable] class ReferencePose {
        public string name;
        public float[] human;
        public Node[] expected;
    }
    [Serializable] class ReferenceSet { public ReferencePose[] poses; }
    [Serializable] class JointError {
        public string clip, bone;
        public Quaternion expected, actual;
        public float degrees, positionMm;
    }
    [Serializable] class PoseReport {
        public List<JointError> joints=new List<JointError>();
    }

    [Serializable] class GestureCurve { public AnimationCurve curve; }

    static void VerifyActorTint() {
        var cast=new Cast();
        try {
            cast.materials.Add(new Material(Resources.Load<Shader>("Actor")));
            cast.materials.Add(new Material(Resources.Load<Shader>("Hair")));
            foreach(var mat in cast.materials) {
                // Both shaders use the same SURFACE pass. A missing property can mask every channel.
                if(!mat.HasProperty("_ColorMask") || mat.GetInt("_ColorMask")!=(int)UnityEngine.Rendering.ColorWriteMask.All)
                    throw new InvalidDataException("Default color channels on "+mat.shader.name);
            }
            cast.outlines.Add((null,0,new Material(Resources.Load<Shader>("ActorOutline"))));
            void Check(Material mat,string key,Color expected) {
                int i=mat.shader.FindPropertyIndex(key);
                if(i<0 || mat.shader.GetPropertyType(i)!=UnityEngine.Rendering.ShaderPropertyType.Color ||
                   mat.GetColor(key)!=expected)
                    throw new InvalidDataException("Actor color mismatch on "+mat.shader.name);
            }
            foreach(var color in new[]{Color.white,new Color(.5f,.25f,.75f),Color.white}) {
                ApplyTint(cast,color==Color.white ? null : new[]{color.r,color.g,color.b});
                foreach(var mat in cast.materials)Check(mat,"_MultiplyColor",color);
                Check(cast.outlines[0].material,"_MultiplyOutlineColor",color);
            }
        } finally {
            foreach(var mat in cast.materials)DestroyImmediate(mat);
            foreach(var edge in cast.outlines)DestroyImmediate(edge.material);
        }
    }

    static void VerifyGestureCurve() {
        var curve=AnimationCurve.Linear(0,0,2,1);
        curve.preWrapMode=WrapMode.ClampForever;
        curve.postWrapMode=WrapMode.Loop;
        var data=JsonUtility.ToJson(new GestureCurve {curve=curve});
        // Binary pre/post modes on the supplied speech curves are 2 and 1.
        if(!data.Contains("\"m_PreInfinity\":2") || !data.Contains("\"m_PostInfinity\":1") ||
           Mathf.Abs(curve.Evaluate(3)-.5f)>1e-5f)
            throw new InvalidDataException("Unexpected speech curve wrap");
        var target=Quaternion.Euler(31,0,-24);
        if(Quaternion.Angle(SpeechRotation(31,-24,.25f),Quaternion.Lerp(Quaternion.identity,target,.25f))>.05f ||
           Quaternion.Angle(SpeechRotation(31,-24,0),Quaternion.identity)>.05f)
            throw new InvalidDataException("Incorrect speech rotation order or weight");
    }

    static void VerifyDriverAxes() {
        // Each component is fed degrees in the serialized rotation order.
        var angles=new Vector3(-19,25,37);
        var x=Quaternion.AngleAxis(angles.x,Vector3.right);
        var y=Quaternion.AngleAxis(angles.y,Vector3.up);
        var z=Quaternion.AngleAxis(angles.z,Vector3.forward);
        var expected=new[]{z*y*x,y*z*x,z*x*y,x*z*y,y*x*z,x*y*z};
        for(int order=0;order<expected.Length;order++) {
            var recovered=DriverAngles(expected[order],order);
            if((recovered-angles).sqrMagnitude>1e-6f ||
               Quaternion.Angle(expected[order],DriverRotation(angles,order))>.05f)
                throw new InvalidDataException("Unexpected driver axis order "+order);
            Axes(order,out _,out int middle,out _,out _);
            foreach(float limit in new[]{-90f,90f}){
                var euler=angles;
                euler[middle]=limit;
                var rotation=DriverRotation(euler,order);
                var roundtrip=DriverRotation(DriverAngles(rotation,order),order);
                if(Quaternion.Angle(rotation,roundtrip)>.05f)
                    throw new InvalidDataException("Driver singularity "+order);
            }
        }
    }

    static void VerifyHandTwist() {
        var root=new GameObject("Hand helper check").transform;
        try {
            var cast=new Cast {root=root,pose=new HumanPose {muscles=new float[HumanTrait.MuscleCount]}};
            var helpers=new List<Driver>();
            foreach(var side in Sides) {
                string source=side+"Hand";
                var wrist=cast.bones[source]=new GameObject(source).transform;
                wrist.SetParent(root,false);
                wrist.localRotation=Quaternion.Euler(15,27,-33);
                var helper=cast.bones[source+"_H"]=new GameObject(source+"_H").transform;
                helper.SetParent(root,false);
                helpers.Add(new Driver {name=helper.name,source=source,axis=new[]{1,0,2},mult=new[]{0f,1.25f,0f}});
            }
            var rig=new SecondaryRig(cast,new List<Part>{new Part {drivers=helpers.ToArray()}});
            cast.pose.muscles[43]=.75f;
            cast.pose.muscles[52]=-.5f;
            rig.Pose(cast,1,true);
            void Check(string name,float angle) {
                if(Quaternion.Angle(cast.bones[name].localRotation,Quaternion.AngleAxis(angle,Vector3.right))>.05f)
                    throw new InvalidDataException("Incorrect forearm twist for "+name);
            }
            Check("LeftHand_H",-24.75f);
            Check("RightHand_H",16.5f);
            // A second seek to the same time must not accumulate the previous angle.
            Array.Clear(cast.pose.muscles,0,cast.pose.muscles.Length);
            rig.Pose(cast,1);
            Check("LeftHand_H",0);
            Check("RightHand_H",0);
        } finally { DestroyImmediate(root.gameObject); }
    }

    static void VerifyGrip() {
        var bone=new GameObject("Grip check").transform;
        try {
            // LeftHand1_I local rotations sampled from the original phone clip
            // and its two-input mixer at 0.17766667 s into the transition.
            var key=new Grip {current=new[]{-.091713f,-.017387f,.012101f,1.098373f,57.865768f,-180f}};
            ApplyGrip(bone,key);
            var full=new Quaternion(.4837625f,-.00838866f,-.8751468f,-.00463707f);
            if(Quaternion.Angle(full,bone.localRotation)>.05f)
                throw new InvalidDataException("Prop Euler order");
            key.current=new[]{-.091713f,-.017387f,.012101f,1.098f,57.866001f,-180f};
            key.prior=new float[6];
            key.mix=.28050074f;
            ApplyGrip(bone,key);
            var mixed=new Quaternion(-.17544194f,.0030411854f,.31738037f,.93192303f);
            if(Quaternion.Angle(mixed,bone.localRotation)>.05f ||
               (bone.localPosition-Vec(key.current)*key.mix).sqrMagnitude>1e-10f)
                throw new InvalidDataException("Prop motion crossfade");
            // Midway between two keys in phoneoff-007, Z passes -180 degrees.
            key=new Grip {current=new[]{-1.912887f,-1.7977635f,1.272755f,-49.435825f,73.922183f,-208.4707955f}};
            ApplyGrip(bone,key);
            var released=new Quaternion(.61157352f,.18955207f,-.76537234f,.06521568f);
            if(Quaternion.Angle(released,bone.localRotation)>.05f)
                throw new InvalidDataException("Prop release rotation");
        } finally { DestroyImmediate(bone.gameObject); }
    }

    static void VerifyDriverResponse() {
        var head=new Driver {
            axis=new[]{0,1,2}, mult=new[]{-.6f,-.6f,-.6f},
            low=new[]{-8f,-10f,-180f},high=new[]{20f,180f,180f}
        };
        if((head.Evaluate(new Vector3(18,-30,10))-new Vector3(-8,18,-6)).sqrMagnitude>1e-8f ||
           (head.Evaluate(new Vector3(-70,50,0))-new Vector3(20,-10,0)).sqrMagnitude>1e-8f)
            throw new InvalidDataException("Head driver limits in output space");
        head.mult=new[]{.0005f,.001f,0};
        head.axis=new[]{2,0,1};
        if((head.Evaluate(new Vector3(18,-30,10))-new Vector3(-.03f,0,.009f)).sqrMagnitude>1e-10f)
            throw new InvalidDataException("Hair translation routing");
    }

    static void VerifySwingClock() {
        var actor=new Cast { root=new GameObject("Swing clock").transform };
        try {
            var rig=new SecondaryRig(actor,new List<Part>());
            foreach(double end in new[]{76,128,352.2466,1532.565,3600,7200}) {
                rig.Pose(actor,end-.5,true);
                for(int i=29;i>=0;i--) {
                    double tick=end-i/60.0;
                    if(!rig.Pending(tick))throw new InvalidDataException("Missing swing sample at "+tick);
                    rig.Pose(actor,tick);
                    if(rig.Pending(tick) || rig.Pending(tick+.01))
                        throw new InvalidDataException("Duplicate swing sample at "+tick);
                }
            }
        } finally {DestroyImmediate(actor.root.gameObject);}
    }

    static void VerifyShadowVolume() {
        var camera=Quaternion.Euler(12,20,5);
        var settings=new Lighting {shadowAngle=new float[]{5,18},mainLightAngle=new float[]{-10,10}};
        if(LocalShadowRotation(null,camera,null)!=ShadowRotation ||
           LocalShadowRotation(settings,camera,null)!=Quaternion.Euler(18,-5,0))
            throw new InvalidDataException("Scene shadow angle");
        settings.shadowMode=1;
        if(LocalShadowRotation(settings,camera,null)!=Quaternion.Euler(10,10,0))
            throw new InvalidDataException("Camera-space MatCap shadow");
        settings.mainLightSpace=1;
        if(camera*LocalShadowRotation(settings,camera,null)!=Quaternion.Euler(-10,10,0))
            throw new InvalidDataException("World-space MatCap shadow");
        settings.shadowMode=2;
        var lights=new[]{new StageLight {type=1,intensity=1,direction=new float[]{1,0,0}}};
        if(camera*LocalShadowRotation(settings,camera,lights)*Vector3.forward!=Vector3.right)
            throw new InvalidDataException("Stage directional shadow");
        var corners=new[]{new Vector3(-1,-.5f,1),Vector3.zero,new Vector3(1,.5f,1),Vector3.zero};
        var actor=new Bounds(new Vector3(0,0,3),new Vector3(12,8,4));
        if(!ShadowVolume(actor,Matrix4x4.identity,corners,ShadowRotation,out var box,out var filter) ||
           Vector3.Distance(box.center,new Vector3(0,0,1.95f))>1e-5f ||
           Mathf.Abs(filter.z+filter.y*2.95f*2.95f-1)>1e-5f ||
           Mathf.Abs(filter.z+filter.y*Mathf.Lerp(.95f*.95f,2.95f*2.95f,.7f))>1e-5f)
            throw new InvalidDataException("Shadow frustum or distance fade");
        var expected=Vector3.zero;
        for(int i=0;i<8;i++) {
            var p=ShadowRotation*new Vector3((i&1)==0?-2.95f:2.95f,(i&2)==0?-1.475f:1.475f,(i&4)==0?-1:1);
            expected=Vector3.Max(expected,p);
        }
        if(Vector3.Distance(box.extents,expected)>1e-5f ||
           ShadowVolume(actor,Matrix4x4.Translate(Vector3.back*6),corners,ShadowRotation,out _,out _) ||
           ShadowVolume(actor,Matrix4x4.Translate(Vector3.right*15),corners,ShadowRotation,out _,out _))
            throw new InvalidDataException("Shadow bounds or culling");
    }

    static void VerifyFurisode() {
        var root=new GameObject("Sleeve check").transform;
        try {
            root.rotation=Quaternion.Euler(12,-32,18);
            var cast=new Cast {root=root};
            Transform Joint(string name,Transform parent) {
                var joint=cast.bones[name]=new GameObject(name).transform;
                joint.SetParent(parent,false);
                return joint;
            }
            Quaternion Xzy(float x,float y,float z) => Quaternion.AngleAxis(y,Vector3.up)*
                Quaternion.AngleAxis(z,Vector3.forward)*Quaternion.AngleAxis(x,Vector3.right);
            Connection Channel(int source,int input,int output,float scale,float min,float max,
                               float x=0,float y=0) => new Connection {
                referenceBone=source,rotationOrder=1,maskAxis=input,outputAxis=output,
                coefficient=scale,min=min,max=max,posOffset=new[]{x,y,0f}
            };
            // The New Year costume's two B panels have opposite local offsets.
            Furisode Panel(string side,float sign,Quaternion upper,Quaternion lower) {
                var arm=Joint(side+"Arm",root);
                var forearm=Joint(side+"ForeArm",arm);
                var hand=Joint(side+"Hand",forearm);
                var auxiliary=Joint(side+"ForeArm_A",arm);
                cast.rest[forearm]=cast.rest[auxiliary]=cast.rest[hand]=Quaternion.identity;
                arm.localRotation=upper;
                forearm.localRotation=lower;
                var bend=Quaternion.AngleAxis(36,new Vector3(0,2,1).normalized);
                hand.localRotation=bend*Quaternion.AngleAxis(sign*27,Vector3.right);
                return new Furisode {
                    target=Joint(side+"FurisodeB_R",auxiliary).name,arm=arm.name,forearm=forearm.name,
                    connections=new[]{
                        Channel(0,0,0,-.6f,0,90,x:sign*.08021f),
                        Channel(0,2,0,1,-20,45),
                        Channel(0,2,2,-.6f,-180,45,y:sign*.07266f),
                        Channel(0,2,2,.5f,-180,0),
                        Channel(0,0,2,-.6f,-20,5),
                        Channel(1,1,2,.6f,-180,20)
                    }
                };
            }
            var left=Panel("Left",-1,Xzy(-55,24,65),Xzy(13,50,-9));
            var right=Panel("Right",1,Xzy(45,-12,-37),Xzy(21,-63,25));
            var copies=Sides.Select(side=>new Driver {
                name=side+"ForeArm_A",source=side+"ForeArm",rotationOrder=0,
                axis=new[]{0,1,2},mult=new[]{1f,1f,1f},
                low=new[]{-180f,-180f,-180f},high=new[]{180f,180f,180f}
            }).ToArray();
            var rig=new SecondaryRig(cast,new List<Part>{new Part {furisode=new[]{left,right},drivers=copies}});
            void Check(Furisode panel,float sign,float roll,float tilt) {
                var joint=cast.bones[panel.target];
                var expected=cast.bones[panel.forearm].rotation*Quaternion.AngleAxis(sign*27,Vector3.right);
                if(Quaternion.Angle(joint.parent.rotation,expected)>.08f)
                    throw new InvalidDataException("Cuff should follow wrist roll only "+panel.target);
                var x=Quaternion.AngleAxis(roll,Vector3.right);
                var position=sign*(Vector3.right*.08021f+x*(Vector3.up*.07266f));
                if((joint.localPosition-position).sqrMagnitude>1e-10f ||
                   Quaternion.Angle(joint.localRotation,x*Quaternion.AngleAxis(tilt,Vector3.forward))>.08f)
                    throw new InvalidDataException("Unexpected sleeve pivot or rotation "+panel.target);
            }
            for(int frame=0;frame<2;frame++) {
                rig.Pose(cast,frame/60f);
                // Clamp the signed products before composition, including the
                // negative roll coefficient and the forearm's upper limit.
                Check(left,-1,33+45,-39+0+5+20);
                Check(right,1,0-20,22.2f-18.5f-20-37.8f);
            }
        } finally { DestroyImmediate(root.gameObject); }
    }

    static void VerifySwingRoot() {
        var body=new GameObject("Swing frame").transform;
        try {
            var cast=new Cast {root=body};
            var reference=new GameObject("Reference").transform;
            var bone=cast.bones["strand"]=new GameObject("Strand").transform;
            var tip=cast.bones["tip"]=new GameObject("Tip").transform;
            reference.SetParent(body,false);
            bone.SetParent(reference,false);
            tip.SetParent(bone,false);
            tip.localPosition=Vector3.down*.2f;
            var part=new Part {swings=new[]{
                new Swing {name="strand",low=new[]{-90f,-90f,-90f},high=new[]{90f,90f,90f}},
                new Swing {name="tip",damping=.95f,spring=.2f}
            }};
            var rig=new SecondaryRig(cast,new List<Part>{part});
            rig.Pose(cast,0);
            body.position=new Vector3(.1f,0,0);
            rig.Pose(cast,0);
            body.rotation=Quaternion.Euler(0,3,0);
            rig.Pose(cast,1f/60);
            if((bone.localRotation*Vector3.down-Vector3.down).sqrMagnitude>1e-9f)
                throw new InvalidDataException("Outer body translation deflected a stationary strand");
            reference.localPosition=new Vector3(.05f,0,0);
            rig.Pose(cast,2f/60);
            if((bone.localRotation*Vector3.down).x>-.15f)
                throw new InvalidDataException("Reference translation did not move the strand");
        } finally { DestroyImmediate(body.gameObject); }
    }

    static void VerifySwingSpan() {
        var root=new GameObject("Contact check");
        try {
            var bone=new Capsule {
                bone=root.transform,
                shape=new BodyCollider {kind=1,a=new[]{0f,0f,0f},b=new[]{1f,.48f,0f},ra=.04f,rb=.06f}
            };
            bone.Update();
            var cap=bone.Constrain(new Vector3(0,.21f,0),0);
            if((cap-new Vector3(0,.26f,0)).sqrMagnitude>1e-10f)
                throw new InvalidDataException("Incorrect capsule height or axis");
            var left=new Vector3(-.2f,0,.03f);
            var right=new Vector3(.2f,0,.03f);
            var push=bone.Separate(left,right,.025f,out float fraction);
            if(Mathf.Abs(fraction-.5f)>1e-5f || (push-Vector3.forward*.045f).sqrMagnitude>1e-10f)
                throw new InvalidDataException("Interior span contact missed");
            if(bone.Separate(left+push,right+push,.025f,out _).sqrMagnitude>1e-10f ||
               bone.Separate(left,left,.025f,out _).sqrMagnitude>0)
                throw new InvalidDataException("Spurious span contact");
            // With the .4 m capsule axis, the two spans below have determinants
            // 4e-6 and 1.6e-5. Only the first must use the parallel branch.
            var parallel=bone.Separate(new Vector3(-.0025f,-.1f,.03f),new Vector3(.0025f,.1f,.03f),
                                       .025f,out var near);
            bone.Separate(new Vector3(-.005f,-.1f,.03f),new Vector3(.005f,.1f,.03f),.025f,out var crossed);
            bone.Separate(new Vector3(.0025f,.22f,.03f),new Vector3(-.0025f,.12f,.03f),.025f,out var end);
            bone.Separate(new Vector3(-.001f,.1f,.03f),new Vector3(.001f,.1f,.03f),.025f,out var shortSpan);
            if(near!=0 || shortSpan!=0 || Mathf.Abs(crossed-.5f)>.0001f || Mathf.Abs(end-.20074813f)>1e-5f ||
               (parallel-new Vector3(-.00331111f,.00008278f,.0397582f)).sqrMagnitude>1e-10f)
                throw new InvalidDataException("Capsule determinant, short span or endpoint projection mismatch");
            bone.shape.mask=1;
            var colliders=new List<Capsule> {bone};
            var swing=new Swing {damping=.9f,stiffness=.03f,spring=.6f};
            var origin=new Vector3(.3f,0,.015f);
            var rest=new Vector3(0,0,.015f);
            var speed=Vector3.up;
            var next=IntegrateTip(swing,origin,rest,Vector3.zero,ref speed,.02f,1,colliders,true,out _);
            if(Mathf.Abs((next-origin).magnitude-.3f)>1e-5f || next.z<.06f || Mathf.Abs(speed.z)<1e-5f)
                throw new InvalidDataException("Settling did not propagate contacts");
            var clear=IntegrateTip(swing,origin,rest,next,ref speed,.02f,2,colliders,true,out _);
            if((clear-rest).sqrMagnitude>1e-10f || Mathf.Abs(speed.z)>1e-6f)
                throw new InvalidDataException("Reset leaked a contact across masks");
            var child=new GameObject("Distal joint").transform;
            child.SetParent(root.transform,false);
            child.localPosition=Vector3.down*.4f;
            var shin=new Capsule {bone=child,
                shape=new BodyCollider {kind=2,a=new[]{.1f,.05f,0f},ra=.04f,rb=.05f}};
            shin.Update();
            if((shin.Constrain(Vector3.down*.31f,0)-Vector3.down*.34f).sqrMagnitude>1e-10f ||
               shin.Constrain(Vector3.down*.39f,0)!=Vector3.down*.39f)
                throw new InvalidDataException("Segment inset or radius mismatch");
        } finally { DestroyImmediate(root); }
    }

    static void VerifySwingRotation() {
        var root=new GameObject("Swing rotation").transform;
        try {
            var cast=new Cast {root=root};
            var anchor=new GameObject("Anchor").transform;
            var joint=cast.bones["Strand"]=new GameObject("Strand").transform;
            var tip=cast.bones["Tip"]=new GameObject("Tip").transform;
            var obstacle=cast.bones["Sphere"]=new GameObject("Sphere").transform;
            anchor.SetParent(root,false);
            joint.SetParent(anchor,false);
            tip.SetParent(joint,false);
            obstacle.SetParent(root,false);
            anchor.localRotation=Quaternion.Euler(15,-30,5);
            var rest=joint.localRotation=Quaternion.Euler(2,37,12);
            var basis=joint.rotation;
            tip.localPosition=Vector3.down*.15f;
            var part=new Part {
                swings=new[]{
                    new Swing {name="Strand",low=new[]{-80f,-80f,-80f},high=new[]{80f,80f,80f}},
                    new Swing {name="Tip",damping=1,mask=1,radius=.01f}
                },
                colliders=new[]{new BodyCollider {name="Sphere",a=new float[3],ra=.06f,rb=.06f,mask=1}}
            };
            var rig=new SecondaryRig(cast,new List<Part>{part});
            foreach(bool contact in new[]{false,true}) {
                anchor.position=Vector3.zero;
                obstacle.position=Vector3.up;
                rig.Pose(cast,0,true);
                // Shift the anchor along local -X. In free motion the tip
                // turns about Z. A sphere behind it adds a separate -X turn.
                anchor.position=basis*(Vector3.left*.06f);
                var z=Quaternion.AngleAxis(Mathf.Atan2(.06f,.15f)*Mathf.Rad2Deg,Vector3.forward);
                var expected=rest*z;
                if(contact) {
                    obstacle.position=anchor.position+basis*(z*tip.localPosition-Vector3.forward*.03f);
                    expected*=Quaternion.AngleAxis(-Mathf.Atan2(.04f,.15f)*Mathf.Rad2Deg,Vector3.right);
                }
                rig.Pose(cast,1f/60);
                if(Quaternion.Angle(joint.localRotation,expected)>.08f ||
                   Mathf.Abs((tip.position-joint.position).magnitude-.15f)>1e-5f)
                    throw new InvalidDataException("Swing rotation or length mismatch, contact="+contact);
            }
        } finally { DestroyImmediate(root.gameObject); }
    }


    static void VerifyUpperCloth() {
        var root=new GameObject("Upper cloth frame").transform;
        try {
            var cast=new Cast {root=root};
            Transform Joint(string name,Transform parent,Vector3 offset) {
                var bone=cast.bones[name]=new GameObject(name).transform;
                bone.SetParent(parent,false);
                bone.localPosition=offset;
                return bone;
            }
            var anchor=Joint("Base",root,Vector3.zero);
            var a=Joint("A",anchor,Vector3.left*.05f);
            var b=Joint("B",anchor,Vector3.right*.05f);
            Joint("ATip",a,Vector3.forward*.1f);
            Joint("BTip",b,Vector3.forward*.1f);
            Joint("Arm",anchor,Vector3.up);
            var data=new UpperClothData {
                anchor="Base",left="A",leftTip="ATip",right="B",rightTip="BTip",
                weight=1,damping=1,average=.25f,
                low=new[]{-7f,-7f,-7f},high=new[]{7f,7f,7f}
            };
            var rig=UpperCloth.Bind(cast,data);
            rig.Pose(1,true);
            anchor.localPosition=Vector3.up*.02f;
            rig.Pose(1,false);
            var expected=Quaternion.AngleAxis(7,Vector3.right);
            if(Quaternion.Angle(a.localRotation,expected)>.05f || Quaternion.Angle(b.localRotation,expected)>.05f)
                throw new InvalidDataException("Upper cloth motion must lag and respect its angular limit");
            root.SetPositionAndRotation(new Vector3(3,1,-2),Quaternion.Euler(0,125,0));
            a.localRotation=Quaternion.identity;
            rig.Pose(0,false);
            if(Quaternion.Angle(a.localRotation,expected)>.05f)
                throw new InvalidDataException("Paused cloth lost its last pose");
            rig.Pose(1,true);
            if(Quaternion.Angle(a.localRotation,Quaternion.identity)>.05f)
                throw new InvalidDataException("Previous cloth inertia survived reset");
            data.leftArm="Arm";
            data.useArmCorrection=true;
            data.upCurve=new[]{new ClothKey {time=0},new ClothKey {time=1,value=.004f}};
            data.sideCurve=new[]{new ClothKey {time=0},new ClothKey {time=1}};
            rig=UpperCloth.Bind(cast,data);
            rig.Pose(1,true);
            float l=Vector3.Dot(a.forward,root.up);
            float r=Vector3.Dot(b.forward,root.up);
            if(!(l>r && r>0 && Mathf.Abs(l/r-3)<.02f))
                throw new InvalidDataException("Arm drive must blend from both unmodified panel rotations");
        } finally { DestroyImmediate(root.gameObject); }
    }

    static void VerifySwingLayer() {
        var root=new GameObject("Chain contacts").transform;
        try {
            var cast=new Cast {root=root};
            cast.bones.Add(root.name,root);
            var swings=new List<Swing>();
            Transform Strand(string name,float x,float limit) {
                var joint=cast.bones[name]=new GameObject(name).transform;
                joint.SetParent(root,false);
                joint.localPosition=new Vector3(x,.15f,.03f);
                var tip=cast.bones[name+"Tip"]=new GameObject(name+"Tip").transform;
                tip.SetParent(joint,false);
                tip.localPosition=Vector3.down*.15f;
                swings.Add(new Swing {name=name,low=new[]{-limit,-limit,-limit},high=new[]{limit,limit,limit}});
                swings.Add(new Swing {name=tip.name,mask=1});
                return tip;
            }
            var left=Strand("A",-.2f,80);
            var middle=Strand("B",0,0);
            var right=Strand("C",.2f,80);
            BodyCollider Sphere(float x) => new BodyCollider {
                name=root.name,a=new[]{x,0f,0f},ra=.05f,rb=.05f,mask=1
            };
            var part=new Part {
                swings=swings.ToArray(),colliders=new[]{Sphere(-.1f),Sphere(.1f)},
                spans=new[]{
                    new SwingSpan {left=middle.name,right=right.name,radius=.025f},
                    new SwingSpan {left=left.name,right=middle.name,radius=.025f}
                }
            };
            new SecondaryRig(cast,new List<Part>{part}).Pose(cast,0);
            // BC moves both tips by .045 along Z and restores their .15 length.
            // AB uses that displaced B before its zero-angle limit is applied.
            if((right.position-new Vector3(.2f,.00632606f,.07310218f)).sqrMagnitude>1e-10f ||
               (left.position-new Vector3(-.20517873f,.00199547f,.05382942f)).sqrMagnitude>1e-10f ||
               (middle.position-new Vector3(0,0,.03f)).sqrMagnitude>1e-10f)
                throw new InvalidDataException("Chain contact order, length projection or angular limit mismatch");
            // A referenced strand reads the other endpoint after placement.
            // The primary endpoint must not move until the following step.
            foreach(var joint in new[]{left.parent,middle.parent,right.parent})
                joint.localRotation=Quaternion.identity;
            swings[2].low=new[]{-80f,-80f,-80f};
            swings[2].high=new[]{80f,80f,80f};
            swings[3].damping=swings[5].damping=1;
            swings[5].mask=0;
            swings[4].secondary=swings[5].secondary=true;
            part.spans=new[]{new SwingSpan {left=middle.name,right=right.name,radius=.025f,deferred=true}};
            var rig=new SecondaryRig(cast,new List<Part>{part});
            rig.Pose(cast,0);
            rig.Pose(cast,1.0/60);
            if(Mathf.Abs(middle.position.z-.03f)>1e-5f || Mathf.Abs(right.position.z-.07310218f)>1e-5f)
                throw new InvalidDataException("Deferred row did not separate the primary and secondary passes");
            rig.Pose(cast,2.0/60);
            if(Mathf.Abs(middle.position.z-.07310218f)>1e-5f)
                throw new InvalidDataException("Deferred primary correction was lost");
            // Fitting entry should match ordinary fixed steps, including the
            // second-pass contact, without advancing the first visible frame.
            for(int tick=3;tick<=StudioSettleSteps;tick++)rig.Pose(cast,tick/60.0);
            var settledMiddle=middle.position;
            var settledRight=right.position;
            rig.Pose(cast,0,enterStudio:true);
            if((middle.position-settledMiddle).sqrMagnitude>1e-10f ||
               (right.position-settledRight).sqrMagnitude>1e-10f ||
               rig.NeedsReset(0) || rig.Pending(0) || !rig.Pending(1.0/60))
                throw new InvalidDataException("Studio entry changed the swing pose or clock");
            rig.Pose(cast,0);
            if((middle.position-settledMiddle).sqrMagnitude>1e-10f)
                throw new InvalidDataException("Paused studio pose advanced twice");
        } finally { DestroyImmediate(root.gameObject); }
    }

    // Follow the whole playback path, including Move, across the last
    // fractional frame of a look tween. The stage yaw must only apply once.
    static void VerifyGazeRelease(Cast cast, float[] human) {
        var host=new GameObject("Gaze release");
        host.SetActive(false);
        var replay=host.AddComponent<Replay>();
        var move=new[]{-.012f,0f,.023f};
        var head=cast.bones["Head"];
        var chest=cast.bones["Spine2"];
        var target=new Target { elevation=15,headWeight=.6f,eyesWeight=.3f,bodyWeight=.1f };
        void Sample(float weight) {
            ApplyBody(cast,human,0,false);
            target.weight=weight;
            replay.Aim(cast,target,Vector3.zero,move);
            ApplyMove(cast,move);
        }
        try {
            foreach(float yaw in new[]{24f,-24f}) {
                cast.root.SetPositionAndRotation(new Vector3(.7f,.12f,-.4f),Quaternion.Euler(0,yaw,0));
                Sample(.00078f);
                var headRotation=head.rotation;
                var chestPosition=chest.position;
                Sample(0);
                float turn=Quaternion.Angle(headRotation,head.rotation);
                float shift=1000*Vector3.Distance(chestPosition,chest.position);
                Debug.Log($"Gaze release {yaw}°: head {turn}°, chest {shift} mm");
                if(turn>.2f || shift>.5f)
                    throw new InvalidDataException("Gaze release changed the actor placement");
            }
        } finally {
            DestroyImmediate(host);
            cast.root.SetPositionAndRotation(Vector3.zero,Quaternion.identity);
            cast.bones["Move"].localPosition=Vector3.zero;
            ApplyBody(cast,human,0,false);
        }
    }

    // Batch validation against a clip whose authoring skeleton was exported
    // in the same pose as its first sample. Inputs stay outside the player.
    public static void VerifyPose() {
        var adv=JsonUtility.FromJson<Frame>("{\"environment\":\"env_adv_room\"}");
        Debug.Log("ADV missing concert payload initialized="+(adv.concert!=null));
        if(IsConcert(adv) || IsConcert(new Frame { environment=Hall, concert=new Concert() }) ||
           !IsConcert(new Frame { environment=Hall, lighting=new Lighting(),
               concert=new Concert { rotation=new float[]{0,0,0,1},environment=new float[]{1,1,1} } }))
            throw new System.IO.InvalidDataException("Incorrect ADV/MV camera selection");
        // Analytic quarter turns independently check the angle order, roll,
        // and camera/world selector consumed by the actor fragment program.
        if((MainLight(new[]{90f,0f},false,90)-new Vector4(0,-1,0,0)).sqrMagnitude>1e-10f ||
           (MainLight(new[]{0f,90f},false,0)-new Vector4(0,1,0,0)).sqrMagnitude>1e-10f ||
           (MainLight(new[]{0f,0f},true,90)-new Vector4(0,0,-1,1)).sqrMagnitude>1e-10f ||
           (RimLight(new[]{0f,90f})-Vector3.down).sqrMagnitude>1e-10f)
            throw new InvalidDataException("Actor light basis mismatch");
        if(Mathf.Abs(OutlineRatio(Camera.FocalLengthToFieldOfView(200f,24f))-.519253f)>1e-5f ||
           Mathf.Abs(OutlineRatio(Camera.FocalLengthToFieldOfView(100f,24f))-.705809f)>1e-5f)
            throw new InvalidDataException("Actor outline FOV mismatch");
        if(BloomLevels(2048,1152,10,out float radius)!=7 || Mathf.Abs(radius-.25f)>1e-5f ||
           BloomLevels(1080,1920,5,out radius)!=4 || Mathf.Abs(radius-.703445f)>1e-5f ||
           BloomLevels(1281,720,0,out radius)!=2 || Mathf.Abs(radius-.410964f)>1e-5f)
            throw new InvalidDataException("Bloom spread or mip limit mismatch");
        var originMark=new Vector3(-2,0,1);
        var eyeMark=originMark+Vector3.up*1.5f;
        var fullAim=FollowAim(1,originMark,eyeMark,1.5f,out float fullSpan);
        var halfAim=FollowAim(2,originMark,eyeMark,1.5f,out float halfSpan);
        var tightAim=FollowAim(3,originMark,eyeMark,1.5f,out float tightSpan);
        if(fullSpan<=halfSpan || halfSpan<=tightSpan || fullAim.y-fullSpan/2>=0 ||
           fullAim.y+fullSpan/2<=1.8f || fullAim.y>=halfAim.y || halfAim.y>=tightAim.y ||
           DampFollow(fullAim,fullAim+Vector3.right*.03f,fullSpan,0)!=fullAim ||
           DampFollow(fullAim,fullAim+Vector3.right*2,fullSpan,.016)!=fullAim+Vector3.right*2 ||
           DampFollow(fullAim,halfAim,halfSpan,-1)!=halfAim)
            throw new InvalidDataException("Concert follow framing or discontinuity mismatch");
        var closeUp=new Lens{focalLength=200,dofSetting=new Focus{active=true,focalPoint=4,fNumber=4,maxBlurSpread=3}};
        if(!FocusCurve(closeUp,.1f,1000,out var curve) || Mathf.Abs(curve.x-5000)>.001f ||
           Mathf.Abs(curve.z-.00004858785f)>1e-9f || Mathf.Abs(curve.w-.004f)>1e-8f ||
           BlurStep(3,1920,1080)!=new Vector2(1.6875f/512,3f/512) ||
           BlurStep(3,1080,1920)!=new Vector2(1.6875f/512,.94921875f/512))
            throw new InvalidDataException("ADV far focus curve or blur offsets");
        closeUp.dofSetting.active=false;
        if(FocusCurve(closeUp,.1f,1000,out _) || FocusCurve(null,.1f,1000,out _))
            throw new InvalidDataException("Focus disabled");
        closeUp.dofSetting.active=true;
        closeUp.focalLength=20;
        if(FocusCurve(closeUp,.1f,1000,out _))
            throw new InvalidDataException("Focus beyond hyperfocal distance");
        var bindings=new[]{new EyeHighlight{hash="lidA",value=.085f},new EyeHighlight{hash="lidB",value=.026f}};
        var eyes=new Actor{hashes=new[]{"lidB","unused","lidA"},values=new[]{1.5f,.7f,.5f}};
        if(Mathf.Abs(HighlightOffset(bindings,eyes)-.0685f)>1e-6f ||
           HighlightOffset(bindings,new Actor{hashes=new[]{"lidB"},values=new[]{-1f}})!=0)
            throw new InvalidDataException("Eyelid highlight offset mismatch");
        var origin=new Vector3(1,1.35f,2);
        var forward=Quaternion.identity;
        var down=LookPoint(origin,forward,new GazePoint{elevation=30},default);
        var right=LookPoint(origin,forward,new GazePoint{azimuth=90,elevation=25},default);
        var camera=LookPoint(origin,forward,new GazePoint{type=1},origin+3*Vector3.forward);
        if(Mathf.Abs(down.y-origin.y+5)>.0001f || (right-origin-Vector3.right*10).magnitude>.0001f ||
           (camera-origin-Vector3.forward*30).magnitude>.0001f)
            throw new InvalidDataException("Gaze pitch, rotation order, or camera distance mismatch");
        var rect=BackdropLayout(new Vector2(300,0),Vector2.one,1080,1920,true);
        if(Mathf.Abs(rect.x*1080-168.75f)>.0001f || Mathf.Abs(rect.z-256f/81)>.0001f ||
           BackdropLayout(Vector2.zero,Vector2.one,1920,1080,true)!=new Vector4(0,0,1,1))
            throw new InvalidDataException("ADV background coverage mismatch");
        foreach(bool bitmap in new[]{false,true}) {
            var wide=BackdropLayout(new Vector2(-250,0),new Vector2(2,2),2390,1344,bitmap);
            if(Mathf.Abs(wide.x*2390+250f*1344/1080)>.0001f ||
               Mathf.Abs(wide.z*2390-2f*1344*16/9)>.001f || wide.w!=2)
                throw new InvalidDataException("Letterboxed ADV canvas uses render target size");
        }
        if(SweatLayers(0)!=Vector4.zero || SweatLayers(.25f)!=new Vector4(.5f,0,0,0) ||
           SweatLayers(.5f)!=new Vector4(1,0,0,0) || SweatLayers(.75f)!=new Vector4(.5f,.5f,0,0) ||
           SweatLayers(1)!=new Vector4(0,1,0,0))
            throw new InvalidDataException("Face sweat layer weights");
        VerifyActorTint();
        VerifyDriverAxes();
        VerifyDriverResponse();
        VerifyHandTwist();
        VerifyGrip();
        VerifySwingClock();
        VerifyFurisode();
        VerifyShadowVolume();
        VerifyGestureCurve();
        VerifySwingSpan();
        VerifySwingLayer();
        VerifyUpperCloth();
        VerifySwingRotation();
        VerifySwingRoot();
        var child=new Swing {damping=.65f,stiffness=.005f,spring=.8f,mass=.4f};
        var speed=SwingStep(child,new Vector3(.01f,0,0),new Vector3(0,0,.02f),Vector3.right);
        if((speed-new Vector3(.0086684f,-.0026672f,.00163366f)).sqrMagnitude>1e-14f)
            throw new InvalidDataException("Unexpected child speed");
        // A reset settles for 2.5, 1.5 and .5 remaining steps. The last
        // velocity uses half a time step, even though the force doubles.
        var settled=IntegrateTip(child,Vector3.zero,.2f*Vector3.right,Vector3.zero,ref speed,
                                 0,0,new List<Capsule>(),true,out _);
        if((speed-new Vector3(.00477334f,-.00370603f,0)).sqrMagnitude>1e-12f ||
           (settled-new Vector3(.19989027f,-.00662406f,0)).sqrMagnitude>1e-12f)
            throw new InvalidDataException("Unexpected ADV swing prewarm");
        var args=Environment.GetCommandLineArgs();
        string Argument(string name) {
            var i=Array.IndexOf(args,name);
            if(i<0||i+1>=args.Length)throw new ArgumentException(name);
            return args[i+1];
        }
        var reference=JsonUtility.FromJson<ReferenceSet>(File.ReadAllText(Argument("-poseReference")));
        var parts=Argument("-poseModels").Split(',').Select(path=>JsonUtility.FromJson<Part>(File.ReadAllText(path))).ToList();
        var report=new PoseReport();
        var cast=new Cast { root=new GameObject("Reference check").transform };
        try {
            SetupRig(cast,parts);
            if(!cast.bones.TryGetValue("Head",out var neutralHead) ||
               Mathf.Abs(cast.eyeHeight-neutralHead.position.y-.05f)>.00001f)
                throw new InvalidDataException("Gaze eye height mismatch");
            if(!cast.angleTarget || cast.angleCurves?.Length!=4)
                throw new InvalidDataException("Missing camera-dependent face curves");
            var headBasis=Quaternion.Euler(0,25,0);
            Vector4 View(float x,float y) => FaceAngles(headBasis,
                headBasis*Quaternion.Euler(x,y,0)*Quaternion.AngleAxis(180,Vector3.up),cast.angleCurves);
            if(View(0,0).sqrMagnitude>1e-6f || View(-45,0).x<.999f || View(45,0).y<.999f ||
               View(0,-45).z<.999f || View(0,90).w<.999f || View(75,90).w>.001f ||
               (View(0,-33)-View(0,33)).sqrMagnitude>1e-6f)
                throw new InvalidDataException("Face curve orientation or wrapping mismatch");
            if(cast.handler==null)throw new InvalidDataException("Humanoid rig unavailable");
            cast.rig=new SecondaryRig(cast,parts);
            foreach(var clip in reference.poses) {
                if(clip.human.Length!=137)throw new InvalidDataException(clip.name);
                Array.Copy(clip.human,42,cast.pose.muscles,0,95);
                cast.pose.bodyPosition=Vec(clip.human,7);
                cast.pose.bodyRotation=Rot(clip.human,10);
                cast.handler.SetHumanPose(ref cast.pose);
                if(Array.IndexOf(args,"-poseGaze")>=0) {
                    var head=cast.bones["Head"];
                    var sample=new BoneSample {
                        human=clip.human,move=new[]{0f,0f,0f},
                        placed=true,transform=new TransformData {scale=Vector3.one}
                    };
                    var single=JsonUtility.FromJson<Target>("{\"type\":1}");
                    if(single.hasPrevious || single.hasPlacement || single.hasCamera)
                        throw new InvalidDataException("Missing look point must retain the actor placement");
                    var before=head.position;
                    var target=JsonUtility.FromJson<Target>(JsonUtility.ToJson(
                        new Target {type=2,bones=10,subject=sample,weight=.6f,previous=new GazePoint{elevation=35}}));
                    var firstOk=TryBonePosition(cast,target.subject,target.bones,out var atRest);
                    var eyeOk=TryBonePosition(cast,sample,(int)HumanBodyBones.LeftEye,out var atEye);
                    var again=TryBonePosition(cast,sample,(int)HumanBodyBones.Head,out var repeated);
                    if(target.type!=2 || target.previous.elevation!=35 || target.weight!=.6f ||
                       !firstOk || !eyeOk || !again ||
                       (repeated-atRest).sqrMagnitude>1e-8f || (atEye-atRest).sqrMagnitude<1e-5f ||
                       atRest.y<.5f || (head.position-before).sqrMagnitude>1e-8f)
                        throw new InvalidDataException($"Independent gaze pose sample mismatch {target.type}, {target.bones}, {target.weight}, {target.previous.elevation}, {target.subject.transform?.scale}, {firstOk}, {eyeOk}, {again}, {atRest}, {atEye}, {repeated}, {head.position-before}");
                    cast.root.position=new Vector3(2,0,1);
                    cast.root.rotation=Quaternion.Euler(0,-24,0);
                    foreach(float angle in new[]{0f,35f,-20f}) {
                        Array.Copy(clip.human,42,cast.pose.muscles,0,95);
                        cast.handler.SetHumanPose(ref cast.pose);
                        var point=head.position+cast.root.rotation*Quaternion.Euler(0,angle,0)*Vector3.forward*10;
                        bool ok=SolveGaze(cast,point,new Target{headWeight=.6f,eyesWeight=.3f,bodyWeight=.1f,weight=1});
                        float Yaw(Transform bone)=>Mathf.DeltaAngle(cast.root.eulerAngles.y,bone.eulerAngles.y);
                        float headYaw=Yaw(head), eyeYaw=Yaw(cast.bones["LeftEye"]);
                        if(!ok || Mathf.Abs(eyeYaw-angle)>Mathf.Abs(angle)*.5f+2 ||
                            Mathf.Abs(headYaw)>Mathf.Abs(angle)+2)
                            throw new InvalidDataException("Unexpected gaze at "+angle+" degrees");
                        Debug.Log($"Gaze {angle}° relative to root: head {headYaw}, eye {eyeYaw}");
                    }
                    VerifyGazeRelease(cast,clip.human);
                }
                cast.rig.Pose(cast,0);
                foreach(var sample in clip.expected) {
                    if(!cast.bones.TryGetValue(sample.name,out var joint))continue;
                    var expected=Rot(sample.rotation);
                    report.joints.Add(new JointError {
                        clip=clip.name,bone=sample.name,expected=expected,actual=joint.localRotation,
                        degrees=Quaternion.Angle(expected,joint.localRotation),
                        positionMm=Vector3.Distance(Vec(sample.position),joint.localPosition)*1000
                    });
                }
            }
            if(report.joints.Count==0)throw new InvalidDataException("No matching bones");
            File.WriteAllText(Argument("-poseReport"),JsonUtility.ToJson(report,true));
        } finally {
            if(cast.probe!=null) {
                cast.probe.handler?.Dispose();
                DestroyImmediate(cast.probe.root.gameObject);
                if(cast.probe.avatar)DestroyImmediate(cast.probe.avatar);
            }
            cast.handler?.Dispose();
            DestroyImmediate(cast.root.gameObject);
            if(cast.avatar)DestroyImmediate(cast.avatar);
        }
    }
}
#endif
