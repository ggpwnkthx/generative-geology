import {DEV_SEED} from '@planet/core';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {describePlaceholderPlanet} from './placeholder-planet.ts';

// The fixed development seed. Nothing in the viewer generates planet data; it draws a placeholder
// sphere and reads this seed from the core, which is the one place the seed constant lives.
const planet = describePlaceholderPlanet(DEV_SEED);

const container = document.getElementById('app');
const overlay = document.getElementById('overlay');
if (container === null || overlay === null) throw new Error('index.html is missing #app or #overlay');

const renderer = new THREE.WebGLRenderer({antialias: true});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
container.append(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x05070c);

const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(0, 0.6, 3.2);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.minDistance = 1.4;
controls.maxDistance = 12;

const globe = new THREE.Mesh(
  new THREE.IcosahedronGeometry(planet.radius, planet.detail),
  new THREE.MeshStandardMaterial({color: planet.color, flatShading: true, roughness: 0.85, metalness: 0.05}),
);
scene.add(globe);
scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x1a1410, 0.9));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(4, 3, 5);
scene.add(sun);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// The skeleton overlay: the seed, the service's health, and the frame time. Sprint 03 replaces it
// with the stats overlay the performance contract asks for.
let serviceStatus = 'checking…';
let frameMs = 0;
let lastFrameAt = performance.now();

void fetch('./api/health')
  .then(response => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
  .then((health: {status?: string}) => {
    serviceStatus = health.status ?? 'unknown';
  })
  .catch(() => {
    serviceStatus = 'not running (start it with "bun run dev:service")';
  });

renderer.setAnimationLoop(now => {
  frameMs = now - lastFrameAt;
  lastFrameAt = now;
  globe.rotation.y = (planet.rotationSpeed * now) / 1000;
  controls.update();
  renderer.render(scene, camera);
  overlay.textContent = [
    'placeholder planet',
    `seed   ${planet.seed}`,
    `bytes  ${planet.seedBytes}`,
    `frame  ${frameMs.toFixed(1)} ms`,
    `service ${serviceStatus}`,
  ].join('\n');
});
