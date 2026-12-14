using System;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;

public partial class Replay
{
    [Serializable] class Swing {
        public string name;
        public bool secondary;
        public float radius, damping, spring, stiffness, mass;
        public int mask;
        public float[] low, high;
    }

    [Serializable] class SwingSpan {
        public string left, right;
        public float radius;
        public bool deferred;
    }

    [Serializable] class BodyCollider {
        public string name;
        public float[] a,b;
        public float ra,rb;
        public int kind, mask;
    }

    class Capsule {
        public Transform bone;
        public BodyCollider shape;
        Vector3 a,axis;
        float length2,ra,rb;
        Vector3 min, max;

        public void Update() {
            var scale=bone.lossyScale;
            float uniform=Mathf.Min(scale.x,Mathf.Min(scale.y,scale.z));
            ra=uniform*shape.ra;
            rb=uniform*shape.rb;
            a=bone.position+bone.rotation*(Vec(shape.a)*uniform);
            var b=a;
            if(shape.kind==1) {
                // B stores the axis index and total height, including the two caps.
                var direction=Vector3.zero;
                direction[(int)shape.b[0]]=shape.b[1]*.5f-shape.ra;
                var half=bone.rotation*(direction*uniform);
                a-=half;
                b+=half;
            } else if(shape.kind==2 && bone.parent) {
                // The two offsets shorten a segment from its distal and proximal ends.
                a=bone.position;
                b=bone.parent.position;
                var segment=b-a;
                var length=segment.magnitude;
                if(length>.01f) {
                    float x=Mathf.Max(0,shape.a[0])*uniform;
                    float y=Mathf.Max(0,shape.a[1])*uniform;
                    float excess=x+y-length;
                    if(excess>0) {
                        x=Mathf.Max(0,x-x*excess/(x+y));
                        y=Mathf.Max(0,y-y*excess/(x+y));
                    }
                    a+=segment*(x/length);
                    b-=segment*(y/length);
                }
            }
            axis=b-a;
            length2=axis.sqrMagnitude;
            var extent=Vector3.one*Mathf.Max(ra,rb);
            min=Vector3.Min(a,b)-extent;
            max=Vector3.Max(a,b)+extent;
        }

        public bool Intersects(Vector3 lo,Vector3 hi) =>
            lo.x<=max.x && hi.x>=min.x && lo.y<=max.y && hi.y>=min.y && lo.z<=max.z && hi.z>=min.z;

        // Adjacent strand tips share one correction perpendicular to their
        // connecting line, including when the nearest point is an endpoint.
        public Vector3 Separate(Vector3 p,Vector3 q,float radius,out float u) {
            var line=q-p;
            var offset=p-a;
            float ll=line.sqrMagnitude;
            u=0;
            if(ll<1e-9f)return Vector3.zero;
            float lo=Vector3.Dot(line,offset);
            float along=0;
            // CollisionCapsuleCapsule uses the same absolute cutoff for
            // squared lengths and the determinant. A nearly parallel pair
            // starts at p, then resolves either end of the other segment.
            const float epsilon=1e-5f;
            if(shape.kind==0)u=Mathf.Clamp01(-lo/ll);
            else if(ll<=epsilon) {
                if(length2>epsilon)along=Mathf.Clamp01(Vector3.Dot(axis,offset)/length2);
            } else if(length2<=epsilon)u=Mathf.Clamp01(-lo/ll);
            else {
                float la=Vector3.Dot(line,axis);
                float ao=Vector3.Dot(axis,offset);
                float det=ll*length2-la*la;
                if(det>epsilon)u=Mathf.Clamp01((la*ao-length2*lo)/det);
                along=(la*u+ao)/length2;
                if(along<0) {
                    along=0;
                    u=Mathf.Clamp01(-lo/ll);
                } else if(along>1) {
                    along=1;
                    u=Mathf.Clamp01((la-lo)/ll);
                }
            }
            var diff=offset+line*u-axis*along;
            float distance=diff.sqrMagnitude;
            float r=radius+Mathf.Lerp(ra,rb,along);
            if(distance>=r*r || distance<1e-12f)return Vector3.zero;
            return Vector3.ProjectOnPlane(diff*(r/Mathf.Sqrt(distance)-1),line);
        }

        public Vector3 Constrain(Vector3 p,float radius) {
            float t=length2>.0000001f?Mathf.Clamp01(Vector3.Dot(p-a,axis)/length2):0;
            var diff=p-(a+axis*t);
            float r=radius+Mathf.Lerp(ra,rb,t);
            float d2=diff.sqrMagnitude;
            if(d2>=r*r||d2<.0000001f)return p;
            return p+diff*(r/Mathf.Sqrt(d2)-1);
        }
    }

    [Serializable] class Driver {
        public string name, source;
        public float[] mult, low, high;
        public int[] axis;
        public int rotationOrder;
        public bool translate;
        [NonSerialized] public Vector3 origin;

        public Vector3 Evaluate(Vector3 angles) {
            var applied=Vector3.zero;
            for(int i=0;i<3;i++) {
                int output=axis[i];
                if(output<0 || output>2 || mult[i]==0)continue;
                // The limits are on the driven channel, after the signed
                // response coefficient (including metres per degree).
                applied[output]+=Mathf.Clamp(angles[i]*mult[i],low[i],high[i]);
            }
            return applied;
        }
    }

    // Extrinsic rotations in the order stored on each auxiliary joint.
    // Unity's localEulerAngles always uses ZXY, including on XZY hair rigs.
    static void Axes(int order,out int i,out int j,out int k,out float sign) {
        switch(order) {
            case 0: i=0;j=1;k=2;sign=1;break;  // XYZ
            case 1: i=0;j=2;k=1;sign=-1;break; // XZY
            case 2: i=1;j=0;k=2;sign=-1;break; // YXZ
            case 3: i=1;j=2;k=0;sign=1;break;  // YZX
            case 5: i=2;j=1;k=0;sign=-1;break; // ZYX
            default:i=2;j=0;k=1;sign=1;break;  // ZXY
        }
    }

    static Vector3 DriverAngles(Quaternion rotation,int order) {
        Axes(order,out int i,out int j,out int k,out float sign);
        var m=Matrix4x4.Rotate(rotation);
        var a=Vector3.zero;
        float sine=Mathf.Clamp(-sign*m[k,i],-1,1);
        if(Mathf.Abs(sine)>.999999f) {
            a[i]=Mathf.Atan2(-sign*m[j,k],m[j,j]);
            a[j]=Mathf.Sign(sine)*Mathf.PI*.5f;
        } else {
            a[i]=Mathf.Atan2(sign*m[k,j],m[k,k]);
            a[j]=Mathf.Asin(sine);
            a[k]=Mathf.Atan2(sign*m[j,i],m[i,i]);
        }
        return a*Mathf.Rad2Deg;
    }

    static Quaternion DriverRotation(Vector3 a,int order) {
        Axes(order,out int i,out int j,out int k,out _);
        Quaternion Axis(int n) => Quaternion.AngleAxis(a[n],n==0?Vector3.right:n==1?Vector3.up:Vector3.forward);
        return Axis(k)*Axis(j)*Axis(i);
    }

    [Serializable] class Furisode {
        public string target, arm, forearm;
        public Connection[] connections;
    }

    [Serializable] class Connection {
        public int referenceBone, rotationOrder, maskAxis, outputAxis;
        public float coefficient, min, max;
        public float[] posOffset;
    }

    // The two cuff anchors use different pivots. The parent is the auxiliary
    // forearm, whose rotation is driven by the humanoid arm tracks above it.
    class Cuff {
        public Transform joint, arm, forearm;
        public Quaternion rest;
        public Connection[] channels;

        public void Apply() {
            var inverse=Quaternion.Inverse(rest);
            var upper=DriverAngles(inverse*arm.localRotation,1);
            var lower=DriverAngles(inverse*forearm.localRotation,1);
            var position=Vector3.zero;
            var rotation=Quaternion.identity;
            // Compose the six local transforms in the supplied order. Each
            // offset sees only the rotations of the preceding channels.
            foreach(var c in channels) {
                var a=c.referenceBone==0?upper:lower;
                float angle=Mathf.Clamp(a[c.maskAxis]*c.coefficient,c.min,c.max);
                var axis=c.outputAxis==0?Vector3.right:Vector3.forward;
                position+=rotation*Vec(c.posOffset);
                rotation*=Quaternion.AngleAxis(angle,axis)*rest;
            }
            joint.localPosition=position;
            joint.localRotation=rotation;
        }
    }

    // ActorSwingJob.ProcessDynamicBones uses the *child* coefficients.
    // Child speed is carried before contacts and angular limits are applied.
    const float SwingDt=.01667f;
    const int AdvPrewarmCount=5;
    const int StudioSettleSteps=45;
    static Vector3 SwingStep(Swing child,Vector3 speed,Vector3 towardRest,Vector3 axis,float remaining=1) {
        float damper=1-child.damping;
        var restore=damper*damper*((remaining+1)*.5f)*towardRest;
        var force=child.stiffness*axis+Vector3.down*(.01f*child.mass);
        return (restore+(speed*child.spring+force)/remaining)*(40f*SwingDt*Mathf.Min(1f,remaining));
    }

    static Vector3 IntegrateTip(Swing child,Vector3 origin,Vector3 rest,Vector3 current,ref Vector3 speed,
                                float radius,int mask,List<Capsule> colliders,bool reset,out Quaternion prediction) {
        var restAxis=(rest-origin).normalized;
        var axis=restAxis;
        prediction=Quaternion.identity;
        float length=(rest-origin).magnitude;
        if(reset) {
            current=rest;
            speed=Vector3.zero;
        }
        // ADV supplies half a fixed step per prewarm count, including
        // the final fractional step. Each step carries the constrained tip.
        // Keep pre-contact velocity for the early-out test and the next step.
        for(float remaining=reset?AdvPrewarmCount*.5f:1f;remaining>0;--remaining) {
            speed=SwingStep(child,speed,rest-current,axis,remaining);
            var delta=current+speed-origin;
            // The next prewarm iteration reads the predicted rotation but
            // the constrained position. Contacts never rewrite this rotation.
            prediction=Quaternion.FromToRotation(axis,delta);
            current=delta.sqrMagnitude>1e-10f?origin+delta.normalized*length:origin;
            foreach(var capsule in colliders) {
                if((mask&capsule.shape.mask)==0)continue;
                var contact=capsule.Constrain(current,radius);
                if(contact!=current)current=origin+(contact-origin).normalized*length;
            }
            if(!reset || (Mathf.Abs(speed.x)<.001f && Mathf.Abs(speed.y)<.001f && Mathf.Abs(speed.z)<.001f))
                break;
            axis=prediction*restAxis;
        }
        return current;
    }

    class SecondaryRig {
        class Link {
            public Transform bone, tip;
            public Swing settings, child;
            public Quaternion rest, pose, prediction;
            public Vector3 speed, current, origin;
            public int depth;
            public float radius, length;
            public int mask;

            public void Correct(Vector3 correction) {
                current=origin+(current+correction-origin).normalized*length;
            }

            public void Place() {
                // Apply the contact correction on top of the free swing.
                // A single rest-to-tip rotation would lose the axial twist.
                var basis=bone.parent.rotation*rest;
                var predicted=prediction*basis;
                var correction=Quaternion.FromToRotation(predicted*tip.localPosition,current-origin);
                var direction=(Quaternion.Inverse(basis)*(correction*predicted)).eulerAngles;
                for(int i=0;i<3;i++)
                    direction[i]=Mathf.Clamp(Angle(direction[i]),settings.low[i],settings.high[i]);
                pose=rest*Quaternion.Euler(direction);
                bone.localRotation=pose;
                current=tip.position;
            }
        }
        class Layer {
            public Link[] links;
            public readonly List<(Link left,Link right,float radius)> spans=new List<(Link,Link,float)>();

            public void ResolveContacts(List<Capsule> body) {
                foreach(var (left,right,radius) in spans) {
                    int mask=left.mask|right.mask;
                    var reach=Vector3.one*radius;
                    foreach(var capsule in body) {
                        var lo=Vector3.Min(left.current,right.current)-reach;
                        var hi=Vector3.Max(left.current,right.current)+reach;
                        if((mask&capsule.shape.mask)==0||!capsule.Intersects(lo,hi))continue;
                        var correction=capsule.Separate(left.current,right.current,radius,out _);
                        if(correction.sqrMagnitude==0)continue;
                        left.Correct(correction);
                        right.Correct(correction);
                    }
                }
            }
        }
        readonly List<Capsule> body=new List<Capsule>();
        readonly List<Link> links=new List<Link>();
        readonly List<UpperCloth> clothes=new List<UpperCloth>();
        readonly Layer[] layers;
        readonly Layer deferredContacts=new Layer();
        readonly int secondaryStart;
        readonly List<Driver> drivers=new List<Driver>();
        // Keep absolute chapter time in double precision. Accumulating
        // 1/60 in a float can otherwise skip a key even in a short seek.
        double clock=-1;
        Matrix4x4 previousBody;

        // SolisActorModelParts.OnRegisterBone replaces the Hand_H expression
        // serialized on the costume with arm DoF 6 (forearm twist).
        readonly List<(Transform joint,int muscle)> handTwists=new List<(Transform,int)>();
        readonly List<(Transform forearm,Transform hand)> sleeveRolls=new List<(Transform,Transform)>();
        readonly List<Cuff> cuffs=new List<Cuff>();
        readonly List<(Transform joint, Vector3 offset,Transform wrist)> sleeves=new List<(Transform,Vector3,Transform)>();

        public SecondaryRig(Cast cast,List<Part> parts) {
            foreach(var part in parts) {
                var first=UpperCloth.Bind(cast,part.upperCloth);
                if(first!=null)clothes.Add(first);
                foreach(var layer in part.extraCloth??Array.Empty<UpperClothData>()) {
                    var cloth=UpperCloth.Bind(cast,layer);
                    if(cloth!=null)clothes.Add(cloth);
                }
            }
            var colliders=parts.SelectMany(p=>p.colliders??Array.Empty<BodyCollider>());
            var swings=parts.SelectMany(p=>p.swings??Array.Empty<Swing>()).ToArray();
            foreach(var rig in parts.SelectMany(p=>p.furisode??Array.Empty<Furisode>())) {
                if(!cast.bones.TryGetValue(rig.target,out var target)||
                   !cast.bones.TryGetValue(rig.arm,out var arm)||
                   !cast.bones.TryGetValue(rig.forearm,out var forearm)||
                   rig.connections==null||rig.connections.Length==0||
                   rig.connections.Any(c=>c.rotationOrder!=1||c.maskAxis<0||c.maskAxis>2||
                       (c.outputAxis!=0&&c.outputAxis!=2)||c.posOffset?.Length!=3))continue;
                cuffs.Add(new Cuff { joint=target, arm=arm, forearm=forearm, rest=target.localRotation,
                                     channels=rig.connections });
            }
            foreach(string side in Sides)
                foreach(string panel in new[]{"FurisodeA_R","FurisodeB_R"})
                    if(cast.bones.TryGetValue(side+panel,out var joint)&&!cuffs.Any(c=>c.joint==joint)&&cast.bones.TryGetValue(side+"Hand",out var wrist))
                        sleeves.Add((joint,joint.localPosition,wrist));
            foreach(var shape in colliders){
                if(!cast.bones.TryGetValue(shape.name,out var bone))continue;
                body.Add(new Capsule {bone=bone,shape=shape});
            }
            foreach(var d in parts.SelectMany(p=>p.drivers??Array.Empty<Driver>()))
                if(cast.bones.TryGetValue(d.name,out var driven)){
                    int twist=d.name=="LeftHand_H"?43:d.name=="RightHand_H"?52:-1;
                    if(twist>=0)handTwists.Add((driven,twist));
                    else if(cast.bones.ContainsKey(d.source)&&d.axis.Length==3){
                        d.origin=driven.localPosition;
                        drivers.Add(d);
                    }
                }
            var chain=new Dictionary<Transform,Swing>();
            foreach(string side in Sides) {
                if(cast.bones.TryGetValue(side+"ForeArm_A",out var auxiliary) &&
                   cuffs.Any(c=>c.joint.parent==auxiliary) &&
                   drivers.Any(d=>d.name==auxiliary.name && !d.translate) &&
                   cast.bones.TryGetValue(side+"Hand",out var hand))
                    sleeveRolls.Add((auxiliary,hand));
            }
            foreach(var s in swings)
                if(cast.bones.TryGetValue(s.name,out var bone))chain[bone]=s;
            foreach(var s in swings){
                if(!cast.bones.TryGetValue(s.name,out var bone))continue;
                foreach(Transform tip in bone){
                    if(!chain.TryGetValue(tip,out var endpoint)||tip.localPosition.sqrMagnitude<.000001f)continue;
                    int depth=0;
                    for(var p=bone.parent;p!=null;p=p.parent)depth++;
                    links.Add(new Link {bone=bone,tip=tip,rest=bone.localRotation,pose=bone.localRotation,
                                        settings=s,child=endpoint,depth=depth,radius=endpoint.radius,mask=endpoint.mask});
                    break;
                }
            }
            var byDepth=links.GroupBy(link=>(link.settings.secondary,link.depth)).ToDictionary(
                group=>group.Key,group=>new Layer {links=group.ToArray()});
            layers=byDepth.OrderBy(pair=>pair.Key.secondary).ThenBy(pair=>pair.Key.depth)
                          .Select(pair=>pair.Value).ToArray();
            secondaryStart=byDepth.Keys.Count(key=>!key.secondary);
            // Preserve authored span order within a layer. Neighbouring
            // spans can both move the same endpoint in one step.
            var endpoints=new Dictionary<string,Link>();
            foreach(var link in links)endpoints[link.tip.name]=link;
            foreach(var pair in parts.SelectMany(p=>p.spans??Array.Empty<SwingSpan>())){
                if(!endpoints.TryGetValue(pair.left,out var a)||!endpoints.TryGetValue(pair.right,out var b))continue;
                if(a.depth!=b.depth||a==b)continue;
                var layer=pair.deferred ? deferredContacts : byDepth[(a.settings.secondary,a.depth)];
                layer.spans.Add((a,b,pair.radius));
            }
        }

        static float Angle(float value) => Mathf.DeltaAngle(0,value);

        int Steps(double time) => (int)Math.Min(11,Math.Max(0,Math.Floor((time-clock)*60+1e-4)));

        public bool Pending(double tick) => Steps(tick)>0;

        public bool NeedsReset(double time) => clock<0 || time<clock-.001f || time-clock>.18f;

        public void Pose(Cast cast,double time,bool reset=false,bool enterStudio=false,Vector3 wind=default) {
            foreach(var d in drivers) {
                var source=cast.bones[d.source];
                var angles=DriverAngles(Quaternion.Inverse(cast.rest[source])*source.localRotation,d.rotationOrder);
                var applied=d.Evaluate(angles);
                var target=cast.bones[d.name];
                if(d.translate)target.localPosition=d.origin+applied;
                else target.localRotation=DriverRotation(applied,d.rotationOrder)*cast.rest[target];
            }
            // HumanPose stores normalized muscle values. The actor registers
            // a signed conversion of -33 degrees on local X for either hand.
            foreach(var (joint,muscle) in handTwists) {
                float twist=cast.pose.muscles?.Length>muscle?cast.pose.muscles[muscle]:0;
                joint.localRotation=Quaternion.AngleAxis(-33f*twist,Vector3.right);
            }
            // The wrist rolls the sleeve around the local forearm axis.
            // Project the relative hand rotation onto X so wrist flexion
            // and deviation do not rotate the cuff.
            foreach(var (auxiliary,hand) in sleeveRolls) {
                var wrist=Quaternion.Inverse(cast.rest[hand])*hand.localRotation;
                var roll=new Quaternion(wrist.x,0,0,wrist.w);
                if(Quaternion.Dot(roll,roll)>1e-10f)auxiliary.localRotation*=roll.normalized;
            }
            foreach(var cuff in cuffs)cuff.Apply();
            // Older exports without the controller use a gravity-aligned fallback.
            // Keep the sleeve width aligned with the forearm. Both panels hang
            // from its lower edge even when the wrist turns to face the camera.
            foreach(var (joint,offset,wrist) in sleeves) {
                var forearm=joint.parent;
                var axis=forearm.right;
                var sign=offset.y>0?-1f:1f;
                var reach=wrist.position-forearm.position;
                var horizontal=Vector3.ProjectOnPlane(axis,Vector3.up);
                // As the elbow bends, the wide panel is supported closer to
                // the wrist. Near vertical, use the character facing direction.
                var forward=Vector3.Cross(horizontal,Vector3.up);
                if(forward.sqrMagnitude<.0001f)forward=cast.root.forward;
                var hanging=Quaternion.LookRotation(forward*sign,Vector3.up*sign);
                var bend=Mathf.Clamp01(-Vector3.Dot(axis,cast.root.right)+.2f);
                var middle=Vector3.Lerp(axis*offset.x,reach*.65f,bend);
                joint.position=forearm.position+middle+hanging*new Vector3(0,offset.y,offset.z);
                joint.rotation=hanging;
            }
            var root=cast.root;
            // Solve the whole chain against the fixed entry pose before its
            // first draw. These steps do not consume any of the motion clock.
            bool seek=enterStudio||reset||NeedsReset(time);
            int steps=enterStudio?1+StudioSettleSteps:seek?1:Steps(time);
            clock=seek?time:clock+steps/60.0;
            if(steps==0) {
                foreach(var cloth in clothes)cloth.Pose(0,false);
                foreach(var link in links)link.bone.localRotation=link.pose;
                return;
            }
            // Contacts are evaluated in world space. Carry the previous state
            // with the body part, leaving Reference and Move free to drive it.
            // Preserve the basis of the last simulated step while paused.
            var basis=root.localToWorldMatrix;
            if(!seek && !previousBody.Equals(basis)) {
                if(Mathf.Abs(previousBody.determinant)<1e-9f)seek=true;
                else {
                    var change=basis*previousBody.inverse;
                    foreach(var link in links) {
                        link.current=change.MultiplyPoint3x4(link.current);
                        link.origin=change.MultiplyPoint3x4(link.origin);
                        link.speed=change.MultiplyVector(link.speed);
                    }
                }
            }
            previousBody=basis;
            foreach(var capsule in body)capsule.Update();
            foreach(var cloth in clothes)cloth.Pose(steps,seek);
            for(int step=0;step<steps;step++)for(int i=0;i<layers.Length;i++) {
                bool initialize=seek && step==0;
                // A row spanning the two passes sees this tick's primary tips
                // and last tick's secondary tips. Only the latter have yet to
                // be integrated. Corrections to primary tips carry forward.
                if(i==secondaryStart && !initialize)deferredContacts.ResolveContacts(body);
                var layer=layers[i];
                foreach(var link in layer.links) {
                    link.bone.localRotation=link.rest;
                    link.origin=link.bone.position;
                    var restTip=link.tip.position;
                    link.length=(restTip-link.origin).magnitude;
                    if(!initialize)link.speed+=wind*link.child.mass;
                    link.current=IntegrateTip(link.child,link.origin,restTip,link.current,ref link.speed,
                                              link.radius,link.mask,body,initialize,out link.prediction);
                }
                // Chain contacts enforce length only. Apply each joint's angular
                // limits once, after all neighbours have shared their corrections.
                layer.ResolveContacts(body);
                foreach(var link in layer.links)link.Place();
            }
        }
    }
}
