// Source for the generated HTTP and Kafka contracts.
import "@typespec/http";
import "@typespec/openapi";

import "./events.tsp";
import "./health.tsp";
import "./tasks.tsp";

using TypeSpec.Http;

/** HTTP contract source; every error response is an RFC 9457 Problem. */
@service(#{ title: "Tasks" })
@server("http://localhost:3000", "local")
@OpenAPI.info(#{ version: "1.0.0" })
namespace Tasks;
