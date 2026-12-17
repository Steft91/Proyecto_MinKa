import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common";
@Injectable()
export class InternalRequestGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<{ headers: Record<string, string | undefined> }>();
    const token = process.env.NOTIFICATIONS_SERVICE_TOKEN;
    if (!token || request.headers.authorization !== `Bearer ${token}`) throw new UnauthorizedException();
    return true;
  }
}
