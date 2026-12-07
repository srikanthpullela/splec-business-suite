import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BranchesController, CompanyController, DepartmentsController } from './company.controller';
import { CompanyService } from './company.service';
import { EmployeesController } from './employees.controller';
import { EmployeesService } from './employees.service';
import { InvitationsController } from './invitations.controller';
import { InvitationsService } from './invitations.service';
import { RolesController } from './roles.controller';
import { RolesService } from './roles.service';

@Module({
  imports: [AuthModule],
  controllers: [CompanyController, DepartmentsController, BranchesController, EmployeesController, InvitationsController, RolesController],
  providers: [CompanyService, EmployeesService, InvitationsService, RolesService],
  exports: [EmployeesService],
})
export class PeopleModule {}
