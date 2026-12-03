import * as THREE from 'three';

const damp = (a: number, b: number, lambda: number, dt: number) => THREE.MathUtils.lerp(a, b, 1 - Math.exp(-lambda * dt));

/** RTS-style orbit camera with smoothing, zoom-to-cursor, bounds and shake. */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  readonly target = new THREE.Vector3(0, 0, 0);
  readonly goal = new THREE.Vector3(0, 0, 0);
  distance = 70;
  goalDistance = 70;
  yaw = 0.75;
  goalYaw = 0.75;
  pitch = 0.82;
  goalPitch = 0.82;
  minDist = 7;
  maxDist = 190;
  bounds = 90;
  cinematic = false;
  private shakeAmt = 0;
  private shakeT = 0;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(38, aspect, 0.5, 6000);
    this.apply();
  }

  pan(dx: number, dz: number) {
    // dx, dz in screen-ish units, scaled by distance
    const s = this.goalDistance * 0.0016;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    this.goal.x += (dx * cos + dz * sin) * s * 60;
    this.goal.z += (-dx * sin + dz * cos) * s * 60;
    this.clampGoal();
  }

  /** Move the goal by a world-space delta (used for drag panning). */
  panWorld(dx: number, dz: number) {
    this.goal.x += dx;
    this.goal.z += dz;
    this.clampGoal();
  }

  orbit(dyaw: number, dpitch: number) {
    this.goalYaw += dyaw;
    this.goalPitch = THREE.MathUtils.clamp(this.goalPitch + dpitch, 0.32, 1.42);
  }

  zoom(factor: number, toward?: THREE.Vector3) {
    const nd = THREE.MathUtils.clamp(this.goalDistance * factor, this.minDist, this.maxDist);
    if (toward && factor < 1) {
      const k = 1 - nd / this.goalDistance;
      this.goal.x += (toward.x - this.goal.x) * k;
      this.goal.z += (toward.z - this.goal.z) * k;
      this.clampGoal();
    }
    this.goalDistance = nd;
  }

  focus(x: number, z: number, dist?: number) {
    this.goal.set(x, 0, z);
    if (dist) this.goalDistance = dist;
    this.clampGoal();
  }

  shake(amount: number) {
    this.shakeAmt = Math.max(this.shakeAmt, amount);
  }

  private clampGoal() {
    this.goal.x = THREE.MathUtils.clamp(this.goal.x, -this.bounds, this.bounds);
    this.goal.z = THREE.MathUtils.clamp(this.goal.z, -this.bounds, this.bounds);
  }

  update(dt: number) {
    if (this.cinematic) {
      this.goalYaw += dt * 0.035;
    }
    this.target.x = damp(this.target.x, this.goal.x, 9, dt);
    this.target.z = damp(this.target.z, this.goal.z, 9, dt);
    this.distance = damp(this.distance, this.goalDistance, 10, dt);
    this.yaw = damp(this.yaw, this.goalYaw, 10, dt);
    this.pitch = damp(this.pitch, this.goalPitch, 10, dt);
    this.shakeT += dt;
    this.shakeAmt = Math.max(0, this.shakeAmt - dt * 2.5);
    this.apply();
  }

  private apply() {
    const cp = Math.cos(this.pitch);
    const off = new THREE.Vector3(cp * Math.sin(this.yaw), Math.sin(this.pitch), cp * Math.cos(this.yaw)).multiplyScalar(this.distance);
    this.camera.position.copy(this.target).add(off);
    if (this.shakeAmt > 0) {
      const a = this.shakeAmt * this.distance * 0.004;
      this.camera.position.x += Math.sin(this.shakeT * 47) * a;
      this.camera.position.y += Math.sin(this.shakeT * 59 + 1) * a;
      this.camera.position.z += Math.sin(this.shakeT * 53 + 2) * a;
    }
    this.camera.lookAt(this.target.x, 0, this.target.z);
  }

  /** Point on the y=0 plane under normalized device coordinates. */
  groundPoint(ndcX: number, ndcY: number, out = new THREE.Vector3()): THREE.Vector3 | null {
    const ray = this.ray(ndcX, ndcY);
    if (Math.abs(ray.direction.y) < 1e-5) return null;
    const t = -ray.origin.y / ray.direction.y;
    if (t < 0) return null;
    return out.copy(ray.origin).addScaledVector(ray.direction, t);
  }

  private rc = new THREE.Raycaster();
  ray(ndcX: number, ndcY: number): THREE.Ray {
    this.rc.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    return this.rc.ray;
  }
}
