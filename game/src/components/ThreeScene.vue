<template>
  <div ref="canvasContainer" class="canvas-container">
    <div v-show="!isPointerLocked" class="hint-text">点击屏幕启用鼠标控制</div>
  </div>
</template>

<script setup>
import { ref, onMounted, onUnmounted } from 'vue';
import * as THREE from 'three';
import { io } from 'socket.io-client';

const canvasContainer = ref(null);
const isPointerLocked = ref(false);
let scene, camera, renderer;
let socket;
let currentUser = null;
let otherUsers = {};
let isMoving = {};
const MOVE_SPEED = 0.1;
const FLOOR_SIZE = 50;
const BOUNDARY = FLOOR_SIZE / 2 - 0.5;
const GRAVITY = 0.5;
const JUMP_FORCE = 8;
const GROUND_Y = 1;
const USER_RADIUS = 0.6; // 用户碰撞半径

let isJumping = false;
let verticalVelocity = 0;
let mouseX = 0;
let cameraRotationY = 0;
const MOUSE_SENSITIVITY = 0.002;
const CAMERA_DISTANCE = 10;
const CAMERA_HEIGHT = 4;
let isPointerLockedInternal = false;

const initThreeJS = () => {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87ceeb);

  camera = new THREE.PerspectiveCamera(
    75,
    window.innerWidth / window.innerHeight,
    0.1,
    1000
  );
  camera.position.set(0, 5, 10);
  camera.lookAt(0, 0, 0);

  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  canvasContainer.value.appendChild(renderer.domElement);

  const ambientLight = new THREE.AmbientLight(0xffffff, 0.5);
  scene.add(ambientLight);

  const directionalLight = new THREE.DirectionalLight(0xffffff, 1);
  directionalLight.position.set(5, 10, 5);
  scene.add(directionalLight);

  const gridHelper = new THREE.GridHelper(50, 50, 0x444444, 0x888888);
  scene.add(gridHelper);

  const planeGeometry = new THREE.PlaneGeometry(50, 50);
  const planeMaterial = new THREE.MeshLambertMaterial({ color: 0x555555 });
  const plane = new THREE.Mesh(planeGeometry, planeMaterial);
  plane.rotation.x = -Math.PI / 2;
  plane.position.y = -0.1;
  scene.add(plane);

  window.addEventListener('resize', onWindowResize);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('click', onPointerLockRequest);
  window.addEventListener('mousemove', onMouseMove);
  document.addEventListener('pointerlockchange', onPointerLockChange);

  animate();
};

const onWindowResize = () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
};

const onKeyDown = (event) => {
  isMoving[event.key] = true;

  // 空格键跳跃
  if (event.key === ' ' && !isJumping && currentUser && currentUser.mesh) {
    isJumping = true;
    verticalVelocity = JUMP_FORCE;
  }
};

const onKeyUp = (event) => {
  isMoving[event.key] = false;
};

const onPointerLockRequest = () => {
  if (!isPointerLockedInternal) {
    canvasContainer.value.requestPointerLock();
  }
};

const onPointerLockChange = () => {
  isPointerLockedInternal = document.pointerLockElement === canvasContainer.value;
  isPointerLocked.value = isPointerLockedInternal;
};

const onMouseMove = (event) => {
  if (!isPointerLockedInternal) return;

  cameraRotationY -= event.movementX * MOUSE_SENSITIVITY;
};

// 检查新位置是否与其他用户碰撞
const checkCollision = (newX, newZ) => {
  const minDistance = USER_RADIUS * 2; // 两个用户的最小距离

  for (const userId in otherUsers) {
    const otherUser = otherUsers[userId];
    if (!otherUser.mesh) continue;

    const dx = newX - otherUser.mesh.position.x;
    const dz = newZ - otherUser.mesh.position.z;
    const distance = Math.sqrt(dx * dx + dz * dz);

    if (distance < minDistance) {
      return true; // 发生碰撞
    }
  }
  return false; // 无碰撞
};

const handleMovement = () => {
  if (!currentUser || !currentUser.mesh) return;

  let moved = false;
  let moveX = 0;
  let moveZ = 0;

  // 根据鼠标方向计算移动
  const forwardX = Math.sin(cameraRotationY);
  const forwardZ = Math.cos(cameraRotationY);
  const rightX = Math.cos(cameraRotationY);
  const rightZ = -Math.sin(cameraRotationY);

  // W：前进
  if (isMoving['w'] || isMoving['W']) {
    moveX -= forwardX * MOVE_SPEED;
    moveZ -= forwardZ * MOVE_SPEED;
    moved = true;
  }
  // S：后退
  if (isMoving['s'] || isMoving['S']) {
    moveX += forwardX * MOVE_SPEED;
    moveZ += forwardZ * MOVE_SPEED;
    moved = true;
  }
  // A：左移
  if (isMoving['a'] || isMoving['A']) {
    moveX -= rightX * MOVE_SPEED;
    moveZ -= rightZ * MOVE_SPEED;
    moved = true;
  }
  // D：右移
  if (isMoving['d'] || isMoving['D']) {
    moveX += rightX * MOVE_SPEED;
    moveZ += rightZ * MOVE_SPEED;
    moved = true;
  }

  if (moved) {
    const newX = currentUser.mesh.position.x + moveX;
    const newZ = currentUser.mesh.position.z + moveZ;

    // 边界检查，限制在地图范围内
    const boundedX = Math.max(-BOUNDARY, Math.min(BOUNDARY, newX));
    const boundedZ = Math.max(-BOUNDARY, Math.min(BOUNDARY, newZ));

    // 碰撞检测，检查是否会与其他用户碰撞
    if (!checkCollision(boundedX, boundedZ)) {
      currentUser.mesh.position.x = boundedX;
      currentUser.mesh.position.z = boundedZ;
    } else {
      // 尝试只移动X轴
      if (!checkCollision(boundedX, currentUser.mesh.position.z)) {
        currentUser.mesh.position.x = boundedX;
      }
      // 尝试只移动Z轴
      else if (!checkCollision(currentUser.mesh.position.x, boundedZ)) {
        currentUser.mesh.position.z = boundedZ;
      }
      // 两个方向都碰撞，则不移动
    }
  }

  // 跳跃和重力处理
  if (isJumping) {
    verticalVelocity -= GRAVITY;
    currentUser.mesh.position.y += verticalVelocity * 0.016;

    // 落地检测
    if (currentUser.mesh.position.y <= GROUND_Y) {
      currentUser.mesh.position.y = GROUND_Y;
      isJumping = false;
      verticalVelocity = 0;
    }
  }

  // 用户模型旋转跟随鼠标方向
  currentUser.mesh.rotation.y = cameraRotationY;

  // 相机跟随（基于鼠标旋转）
  const cameraX = currentUser.mesh.position.x + Math.sin(cameraRotationY) * CAMERA_DISTANCE;
  const cameraZ = currentUser.mesh.position.z + Math.cos(cameraRotationY) * CAMERA_DISTANCE;
  camera.position.set(cameraX, currentUser.mesh.position.y + CAMERA_HEIGHT, cameraZ);
  camera.lookAt(currentUser.mesh.position);

  // 发送位置更新（跳跃时也要更新Y坐标）
  if (moved || isJumping) {
    socket.emit('userMove', {
      x: currentUser.mesh.position.x,
      y: currentUser.mesh.position.y - 1,
      z: currentUser.mesh.position.z,
    });
  }
};

const createUserMesh = (user, isCurrent = false) => {
  const geometry = new THREE.BoxGeometry(1, 2, 1);
  const material = new THREE.MeshLambertMaterial({ color: user.color });
  const mesh = new THREE.Mesh(geometry, material);
  // 使用服务端发送的位置，y坐标+1是因为模型高度为2，中心在1位置
  mesh.position.set(user.x, user.y + 1, user.z);
  console.log(`Creating mesh for user ${user.id} at position:`, mesh.position);
  scene.add(mesh);

  // 添加用户名称标签
  const userName = isCurrent ? `${user.id.substring(0, 6)} (你)` : user.id.substring(0, 6);
  const labelColor = isCurrent ? '#00ff00' : '#ffffff';
  const labelSprite = createTextSprite(userName, labelColor);
  labelSprite.position.y = 2.5;
  mesh.add(labelSprite);

  if (isCurrent) {
    const indicatorGeometry = new THREE.BoxGeometry(1.2, 0.1, 1.2);
    const indicatorMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const indicator = new THREE.Mesh(indicatorGeometry, indicatorMaterial);
    indicator.position.y = -1.05;
    mesh.add(indicator);
  }

  return mesh;
};

const removeUserMesh = (userId) => {
  if (otherUsers[userId] && otherUsers[userId].mesh) {
    scene.remove(otherUsers[userId].mesh);
    delete otherUsers[userId];
  }
};

const createTextSprite = (text, color = '#ffffff') => {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  const fontSize = 20;

  context.font = `bold ${fontSize}px Arial`;
  const textWidth = context.measureText(text).width;

  canvas.width = textWidth;
  canvas.height = fontSize;

  context.font = `bold ${fontSize}px Arial`;
  context.fillStyle = color;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(text, canvas.width / 2, canvas.height / 2);

  const texture = new THREE.CanvasTexture(canvas);
  const spriteMaterial = new THREE.SpriteMaterial({ map: texture });
  const sprite = new THREE.Sprite(spriteMaterial);
  sprite.scale.set(1.5, 0.75, 1);

  return sprite;
};

const initWebSocket = () => {
  socket = io('http://localhost:3030', {
    transports: ['websocket'],
  });

  socket.on('connect', () => {
    console.log('Connected to server');
  });

  socket.on('userInit', (user) => {
    console.log('User initialized with server position:', user);
    currentUser = {
      id: user.id,
      x: user.x,
      y: user.y,
      z: user.z,
      color: user.color,
      mesh: null,
    };
    // 创建用户mesh，位置由服务端决定
    currentUser.mesh = createUserMesh(currentUser, true);
    console.log('Current user mesh position:', currentUser.mesh.position);
  });

  socket.on('usersList', (users) => {
    console.log('Users list received from server:', users);
    users.forEach((user) => {
      // 只添加其他用户，不添加当前用户（当前用户通过userInit事件初始化）
      if (user.id !== socket.id && !otherUsers[user.id]) {
        console.log(`Adding other user ${user.id} at position:`, { x: user.x, y: user.y, z: user.z });
        otherUsers[user.id] = {
          id: user.id,
          x: user.x,
          y: user.y,
          z: user.z,
          color: user.color,
          mesh: createUserMesh(user, false),
        };
      }
    });
  });

  socket.on('userJoined', (user) => {
    console.log('User joined:', user);
    if (user.id !== socket.id && !otherUsers[user.id]) {
      console.log(`Creating mesh for joined user ${user.id} at position:`, { x: user.x, y: user.y, z: user.z });
      otherUsers[user.id] = {
        id: user.id,
        x: user.x,
        y: user.y,
        z: user.z,
        color: user.color,
        mesh: createUserMesh(user, false),
      };
    }
  });

  socket.on('userMoved', (user) => {
    if (user.id !== socket.id && otherUsers[user.id]) {
      otherUsers[user.id].mesh.position.set(
        user.x,
        user.y + 1,
        user.z
      );
    }
  });

  socket.on('userLeft', (data) => {
    console.log('User left:', data.id);
    removeUserMesh(data.id);
  });
};

const animate = () => {
  requestAnimationFrame(animate);
  handleMovement();
  renderer.render(scene, camera);
};

onMounted(() => {
  initThreeJS();
  initWebSocket();
});

onUnmounted(() => {
  if (socket) {
    socket.disconnect();
  }
  window.removeEventListener('resize', onWindowResize);
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('keyup', onKeyUp);
  window.removeEventListener('click', onPointerLockRequest);
  window.removeEventListener('mousemove', onMouseMove);
  document.removeEventListener('pointerlockchange', onPointerLockChange);
});
</script>

<style scoped>
.canvas-container {
  width: 100vw;
  height: 100vh;
  overflow: hidden;
  margin: 0;
  padding: 0;
  cursor: crosshair;
  position: relative;
}

.hint-text {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  color: white;
  font-size: 24px;
  text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.8);
  pointer-events: none;
  z-index: 10;
}
</style>