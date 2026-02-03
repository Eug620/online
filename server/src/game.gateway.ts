import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayConnection,
  OnGatewayDisconnect,
  MessageBody,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';

interface User {
  id: string;
  x: number;
  y: number;
  z: number;
  color: string;
}

@WebSocketGateway({
  cors: {
    origin: '*',
  },
})
export class GameGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

  private users: Map<string, User> = new Map();

  private colors = [
    0xff0000, 0x00ff00, 0x0000ff, 0xffff00, 0xff00ff, 0x00ffff,
    0xff8800, 0x00ff88, 0x8800ff, 0xff0088, 0x88ff00, 0x0088ff,
  ];

  private getRandomColor(): string {
    const colorIndex = Math.floor(Math.random() * this.colors.length);
    return '#' + this.colors[colorIndex].toString(16).padStart(6, '0');
  }

  private getRandomPosition(): { x: number; y: number; z: number } {
    const floorSize = 50;
    const halfSize = floorSize / 2;
    const margin = 1;
    return {
      x: (Math.random() * (floorSize - margin * 2)) - halfSize + margin,
      y: 0,
      z: (Math.random() * (floorSize - margin * 2)) - halfSize + margin,
    };
  }

  handleConnection(client: Socket) {
    const userId = client.id;
    const position = this.getRandomPosition();
    
    const user: User = {
      id: userId,
      x: position.x,
      y: position.y,
      z: position.z,
      color: this.getRandomColor(),
    };
    this.users.set(userId, user);

    client.emit('userInit', user);

    client.emit('usersList', Array.from(this.users.values()));

    this.server.emit('userJoined', user);
  }

  handleDisconnect(client: Socket) {
    const userId = client.id;
    const user = this.users.get(userId);
    if (user) {
      this.users.delete(userId);
      this.server.emit('userLeft', { id: userId });
    }
  }

  @SubscribeMessage('userMove')
  handleUserMove(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { x: number; y: number; z: number },
  ) {
    const userId = client.id;
    const user = this.users.get(userId);
    if (user) {
      user.x = data.x;
      user.y = data.y;
      user.z = data.z;
      this.server.emit('userMoved', user);
    }
  }
}