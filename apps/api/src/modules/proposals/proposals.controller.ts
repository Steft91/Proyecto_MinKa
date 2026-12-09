import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { GoogleSessionGuard } from '../identity/google-session.guard.js';
import type { SessionRequest } from '../access-control/session-request.js';
import { ProposerGuard } from '../access-control/access-control.guards.js';
import { CreateProposalDto, UpdateProposalDto } from './create-proposal.dto.js';
import { ProposalsService } from './proposals.service.js';

@Controller('proposals')
@UseGuards(GoogleSessionGuard)
export class ProposalsController {
  constructor(private readonly proposals: ProposalsService) {}

  @Get('eligibility')
  eligibility(@Req() req: SessionRequest) {
    return this.proposals.eligibility(req.sesion);
  }

  @Get('me')
  mine(@Req() req: SessionRequest) {
    return this.proposals.getMine(req.sesion);
  }

  @Get(':id/history')
  history(
    @Req() req: SessionRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.proposals.getHistory(req.sesion, id);
  }

  @Get(':id')
  detail(
    @Req() req: SessionRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.proposals.getByIdAuthorized(req.sesion, id);
  }

  @Patch(':id')
  @UseGuards(ProposerGuard)
  update(
    @Req() req: SessionRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: UpdateProposalDto,
  ) {
    return this.proposals.updateOwned(req.sesion, id, body);
  }

  @Post()
  @UseGuards(ProposerGuard)
  create(
    @Req() req: SessionRequest,
    @Body() body: CreateProposalDto,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.proposals.create(req.sesion, body, clave);
  }
}
