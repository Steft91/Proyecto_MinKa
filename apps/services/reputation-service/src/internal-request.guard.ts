import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common";

@Injectable()
export class InternalRequestGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const expected = process.env.REPUTATION_SERVICE_TOKEN;
    const request = context.switchToHttp().getRequest<{ headers: Record<string, string | undefined> }>();
    if (!expected || request.headers.authorization !== `Bearer ${expected}`) throw new UnauthorizedException();
    return true;
  }
}
