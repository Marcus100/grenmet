"""Hidden aliases for the retired ``/printix`` paths (issue #2851, slice 1).

Cached phone builds and paired gate phones still call the old paths, so each
retired path is served by the same endpoint, dependencies and rate limits as the
new path. The alias routes are left out of the OpenAPI document and answer with
``Deprecation``, ``Sunset`` and a ``Link`` to their successor.

Sunset rule: the aliases are removed in slice 7 (C2), only after at least two
releases have shipped since the schema move (C1) and no ``/printix`` request has
been seen for 14 days. ``SUNSET`` is the date promised to clients meanwhile.
"""

from fastapi import APIRouter, Depends, Request, Response
from fastapi.routing import APIRoute

#: The date the retired paths may stop working (HTTP-date, RFC 9110).
SUNSET = "Wed, 30 Jun 2027 00:00:00 GMT"
OLD_PREFIX = "/printix"
NEW_PREFIX = "/ticketing"


async def _retired_path(request: Request, response: Response) -> None:
    """Mark a retired-path answer as deprecated and point at its successor."""
    successor = request.url.path.replace(OLD_PREFIX, NEW_PREFIX, 1)
    response.headers["Deprecation"] = "true"
    response.headers["Sunset"] = SUNSET
    response.headers["Link"] = f'<{successor}>; rel="successor-version"'


def add_retired_aliases(router: APIRouter) -> None:
    """Append a hidden copy of every route under ``router.prefix`` at the old path.

    The copy shares the endpoint, the dependencies and the response options of the
    route it copies. Call it at the end of the module that declares the routes.
    """
    new_prefix = router.prefix
    if not new_prefix.startswith(NEW_PREFIX):
        raise ValueError(f"router prefix {new_prefix!r} is not under {NEW_PREFIX}")
    old_prefix = OLD_PREFIX + new_prefix.removeprefix(NEW_PREFIX)
    alias = APIRouter()
    for route in list(router.routes):
        if not isinstance(route, APIRoute) or not route.path.startswith(new_prefix):
            continue
        alias.add_api_route(
            old_prefix + route.path.removeprefix(new_prefix),
            route.endpoint,
            response_model=route.response_model,
            status_code=route.status_code,
            tags=route.tags,
            dependencies=[Depends(_retired_path), *route.dependencies],
            summary=route.summary,
            description=route.description,
            response_description=route.response_description,
            responses=route.responses,
            deprecated=route.deprecated,
            methods=route.methods,
            response_model_include=route.response_model_include,
            response_model_exclude=route.response_model_exclude,
            response_model_by_alias=route.response_model_by_alias,
            response_model_exclude_unset=route.response_model_exclude_unset,
            response_model_exclude_defaults=route.response_model_exclude_defaults,
            response_model_exclude_none=route.response_model_exclude_none,
            include_in_schema=False,
            response_class=route.response_class,
            name=route.name,
            callbacks=route.callbacks,
            openapi_extra=route.openapi_extra,
        )
    router.routes.extend(alias.routes)
