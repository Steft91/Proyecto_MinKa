import { Body, Controller, Get, Param, Patch, Post, UseGuards } from "@nestjs/common";
import { IsEmail, IsObject, IsString, IsUUID, MaxLength } from "class-validator";
import { InternalRequestGuard } from "./internal-request.guard.js";
import { NotificationService } from "./notification.service.js";
class EnqueueDto {
  @IsString() @MaxLength(180) evento_clave!: string;
  @IsUUID() id_destinatario!: string;
  @IsEmail() destinatario_correo!: string;
  @IsString() @MaxLength(300) titulo!: string;
  @IsString() @MaxLength(10000) mensaje!: string;
  @IsObject() payload!: Record<string, unknown>;
}
@Controller("notifications")
@UseGuards(InternalRequestGuard)
export class NotificationController {
  constructor(private readonly service: NotificationService) {}
  @Post() enqueue(@Body() body: EnqueueDto) { return this.service.enqueue(body); }
  @Get(":userId") list(@Param("userId") userId: string) { return this.service.list(userId); }
  @Patch(":userId/:notificationId/read") markRead(@Param("userId") userId: string, @Param("notificationId") notificationId: string) { return this.service.markRead(userId, notificationId); }
}
