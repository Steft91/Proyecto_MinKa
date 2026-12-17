import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../access-control/access-control.guards.js';
import type { SessionRequest } from '../access-control/session-request.js';
import { GoogleSessionGuard } from '../identity/google-session.guard.js';
import { AttendanceService } from './attendance.service.js';
import { FinalizeAttendanceDto, IssueQrAttendanceDto, ReportAttendanceExceptionDto, ResolveAttendanceExceptionDto, ScanQrAttendanceDto } from './attendance.dto.js';

@Controller('activities')
@UseGuards(GoogleSessionGuard)
export class ActivityAttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get(':id/attendance')
  panel(@Req() req: SessionRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.attendance.panel(req.sesion, id);
  }

  @Post(':id/attendance/open')
  open(@Req() req: SessionRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.attendance.open(req.sesion, id);
  }

  @Post(':id/attendance/qr')
  issueQr(
    @Req() req: SessionRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: IssueQrAttendanceDto,
  ) {
    return this.attendance.issueQr(req.sesion, id, input);
  }

  @Post(':id/attendance/scan')
  scanQr(
    @Req() req: SessionRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: ScanQrAttendanceDto,
  ) {
    return this.attendance.scanQr(req.sesion, id, input);
  }

  @Post(':id/attendance/exceptions')
  report(
    @Req() req: SessionRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: ReportAttendanceExceptionDto,
  ) {
    return this.attendance.reportException(req.sesion, id, input);
  }

  @Post(':id/attendance/close')
  close(@Req() req: SessionRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.attendance.close(req.sesion, id);
  }

  @Post(':id/attendance/finalize')
  finalize(
    @Req() req: SessionRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: FinalizeAttendanceDto,
  ) {
    return this.attendance.finalizeEarly(req.sesion, id, input);
  }
}

@Controller('admin/attendance/exceptions')
@UseGuards(GoogleSessionGuard, AdminGuard)
export class AdminAttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get()
  pending(@Req() req: SessionRequest) {
    return this.attendance.pendingExceptions(req.sesion);
  }

  @Get('history')
  history(@Req() req: SessionRequest) {
    return this.attendance.exceptionHistory(req.sesion);
  }

  @Post(':id/retry-settlement')
  retrySettlement(@Req() req: SessionRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.attendance.retryFinalizationSettlement(req.sesion, id);
  }

  @Post(':id/decision')
  decide(
    @Req() req: SessionRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: ResolveAttendanceExceptionDto,
  ) {
    return this.attendance.resolveException(req.sesion, id, input);
  }
}
