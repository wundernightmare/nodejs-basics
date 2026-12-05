/** Global because providers on AppModule are not visible to imported feature modules. */
import { Global, Module } from "@nestjs/common";

import { UNIT_OF_WORK } from "@base/common";
import { PgUnitOfWork } from "@base/database";

@Global()
@Module({
  providers: [{ provide: UNIT_OF_WORK, useClass: PgUnitOfWork }],
  exports: [UNIT_OF_WORK],
})
export class UnitOfWorkModule {}
