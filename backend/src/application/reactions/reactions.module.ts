import { Module } from '@nestjs/common';
import { InfrastructureReactionsModule } from '@infrastructure/reactions/reactions.module';
// Reactions on an *issue* are gated by that issue's kind (issue.read.task /
// issue.read.bug), so both use-cases read the issue behind the target id.
import { InfrastructureIssuesModule } from '@infrastructure/issues/issues.module';
import { GetReactionsUseCase, ToggleReactionUseCase } from './use-cases';

const useCases = [GetReactionsUseCase, ToggleReactionUseCase];

@Module({
  imports: [InfrastructureReactionsModule, InfrastructureIssuesModule],
  providers: [...useCases],
  exports: [...useCases],
})
export class ApplicationReactionsModule {}
