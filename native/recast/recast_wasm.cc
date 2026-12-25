// C ABI wrapper around Recast Navigation (voxel navmesh build) and Detour (queries), built to
// WebAssembly by scripts/build-recast.sh. Single-tile ("solo") navmesh: one call builds the whole
// mesh from triangle geometry and agent parameters, then Detour answers nearest-polygon and path
// queries against it. Every failure is reported through a status code; nothing is silently replaced.
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <new>

#include "Recast.h"
#include "DetourAlloc.h"
#include "DetourNavMesh.h"
#include "DetourNavMeshBuilder.h"
#include "DetourNavMeshQuery.h"
#include "DetourStatus.h"

#define RN_EXPORT extern "C" __attribute__((visibility("default")))

namespace {

constexpr uint32_t kMagic = 0x524e4d31;  // "RNM1"
constexpr uint32_t kVersion = 1;
constexpr int kMaxQueryNodes = 2048;

struct NavHandle {
  dtNavMesh* mesh = nullptr;
  dtNavMeshQuery* query = nullptr;
  dtQueryFilter filter;
};

// Parameter block layout, passed as a float array (see native build docs in src/game/recast-navigation):
//   0 cellSize, 1 cellHeight, 2 agentHeight, 3 agentRadius, 4 agentMaxClimb, 5 maxSlopeDegrees,
//   6 maxEdgeLen (cells), 7 maxSimplificationError, 8 minRegionArea (cells), 9 mergeRegionArea (cells),
//   10 maxVertsPerPoly, 11 detailSampleDist (world units), 12 detailSampleMaxError (world units).
constexpr int kParamCount = 13;

void free_nav(NavHandle* h) {
  if (!h) return;
  if (h->query) dtFreeNavMeshQuery(h->query);
  if (h->mesh) dtFreeNavMesh(h->mesh);
  delete h;
}

// Builds the solo navmesh. Returns a status code, writing the result handle to *out on success.
// Status codes: 0 ok, 1 invalid input, 2 degenerate bounds, 3 heightfield failed, 4 no walkable area,
// 5 navmesh data failed, 6 navmesh init failed, 7 out of memory.
int build_solo(const float* verts, int nv, const int* tris, int nt, const float* p, NavHandle** out) {
  if (!verts || !tris || !p || !out || nv < 3 || nt < 1) return 1;
  const float cs = p[0], ch = p[1];
  if (!(cs > 0.f) || !(ch > 0.f)) return 1;
  for (int i = 0; i < nt * 3; ++i) if (tris[i] < 0 || tris[i] >= nv) return 1;

  rcConfig cfg;
  std::memset(&cfg, 0, sizeof(cfg));
  cfg.cs = cs;
  cfg.ch = ch;
  cfg.walkableSlopeAngle = p[5];
  cfg.walkableHeight = static_cast<int>(std::ceil(p[2] / ch));
  cfg.walkableClimb = static_cast<int>(std::floor(p[4] / ch));
  cfg.walkableRadius = static_cast<int>(std::ceil(p[3] / cs));
  cfg.maxEdgeLen = static_cast<int>(p[6]);
  cfg.maxSimplificationError = p[7];
  cfg.minRegionArea = static_cast<int>(p[8]);
  cfg.mergeRegionArea = static_cast<int>(p[9]);
  cfg.maxVertsPerPoly = static_cast<int>(p[10]);
  // Upstream bug (reproduced with AddressSanitizer, see AUDIT/FAILURES.md F-10): with detailSampleDist == 0,
  // buildPolyDetail never fills its hull array but still triangulates it, reading out of bounds. Use the
  // RecastDemo default (cell size * 6) whenever the caller asks for zero or a negative distance.
  cfg.detailSampleDist = p[11] > 0.f ? p[11] : cs * 6.f;
  cfg.detailSampleMaxError = p[12];
  cfg.borderSize = 0;  // solo mesh: no tile border, as in RecastDemo's Sample_SoloMesh
  if (cfg.walkableHeight < 3 || cfg.maxVertsPerPoly < 3 || cfg.maxVertsPerPoly > 6) return 1;

  rcVcopy(cfg.bmin, &verts[0]);
  rcVcopy(cfg.bmax, &verts[0]);
  for (int i = 1; i < nv; ++i) rcVmin(cfg.bmin, &verts[i * 3]), rcVmax(cfg.bmax, &verts[i * 3]);
  rcCalcGridSize(cfg.bmin, cfg.bmax, cs, &cfg.width, &cfg.height);
  if (cfg.width <= 0 || cfg.height <= 0) return 2;

  rcContext ctx;
  rcHeightfield* solid = new (std::nothrow) rcHeightfield();
  rcCompactHeightfield* chf = new (std::nothrow) rcCompactHeightfield();
  rcContourSet* cset = new (std::nothrow) rcContourSet();
  rcPolyMesh* pmesh = new (std::nothrow) rcPolyMesh();
  rcPolyMeshDetail* dmesh = new (std::nothrow) rcPolyMeshDetail();
  int status = 7;
  unsigned char* navData = nullptr;
  int navDataSize = 0;
  NavHandle* h = nullptr;
  const int ntCount = nt;
  unsigned char* areas = static_cast<unsigned char*>(std::malloc(ntCount));
  if (!solid || !chf || !cset || !pmesh || !dmesh || !areas) goto done;

  if (!rcCreateHeightfield(&ctx, *solid, cfg.width, cfg.height, cfg.bmin, cfg.bmax, cfg.cs, cfg.ch)) { status = 3; goto done; }
  std::memset(areas, 0, ntCount);
  rcMarkWalkableTriangles(&ctx, cfg.walkableSlopeAngle, verts, nv, tris, ntCount, areas);
  if (!rcRasterizeTriangles(&ctx, verts, nv, tris, areas, ntCount, *solid, cfg.walkableClimb)) { status = 3; goto done; }
  rcFilterLowHangingWalkableObstacles(&ctx, cfg.walkableClimb, *solid);
  rcFilterLedgeSpans(&ctx, cfg.walkableHeight, cfg.walkableClimb, *solid);
  rcFilterWalkableLowHeightSpans(&ctx, cfg.walkableHeight, *solid);
  if (!rcBuildCompactHeightfield(&ctx, cfg.walkableHeight, cfg.walkableClimb, *solid, *chf)) { status = 3; goto done; }
  if (!rcErodeWalkableArea(&ctx, cfg.walkableRadius, *chf)) { status = 3; goto done; }
  if (!rcBuildDistanceField(&ctx, *chf)) { status = 3; goto done; }
  if (!rcBuildRegions(&ctx, *chf, 0, cfg.minRegionArea, cfg.mergeRegionArea)) { status = 3; goto done; }
  if (!rcBuildContours(&ctx, *chf, cfg.maxSimplificationError, cfg.maxEdgeLen, *cset)) { status = 3; goto done; }
  if (cset->nconts == 0) { status = 4; goto done; }
  if (!rcBuildPolyMesh(&ctx, *cset, cfg.maxVertsPerPoly, *pmesh)) { status = 3; goto done; }
  if (pmesh->npolys == 0) { status = 4; goto done; }
  if (!rcBuildPolyMeshDetail(&ctx, *pmesh, *chf, cfg.detailSampleDist, cfg.detailSampleMaxError, *dmesh)) { status = 3; goto done; }

  // Walkable polygons get flag 1 so filters can include or exclude them; area 0 is the walkable area.
  for (int i = 0; i < pmesh->npolys; ++i) {
    if (pmesh->areas[i] == RC_WALKABLE_AREA) pmesh->areas[i] = 0;
    pmesh->flags[i] = pmesh->areas[i] == 0 ? 1 : 0;
  }

  {
    dtNavMeshCreateParams params;
    std::memset(&params, 0, sizeof(params));
    params.verts = pmesh->verts;
    params.vertCount = pmesh->nverts;
    params.polys = pmesh->polys;
    params.polyAreas = pmesh->areas;
    params.polyFlags = pmesh->flags;
    params.polyCount = pmesh->npolys;
    params.nvp = pmesh->nvp;
    params.detailMeshes = dmesh->meshes;
    params.detailVerts = dmesh->verts;
    params.detailVertsCount = dmesh->nverts;
    params.detailTris = dmesh->tris;
    params.detailTriCount = dmesh->ntris;
    params.walkableHeight = p[2];
    params.walkableRadius = p[3];
    params.walkableClimb = p[4];
    rcVcopy(params.bmin, pmesh->bmin);
    rcVcopy(params.bmax, pmesh->bmax);
    params.cs = cfg.cs;
    params.ch = cfg.ch;
    params.buildBvTree = true;
    if (!dtCreateNavMeshData(&params, &navData, &navDataSize)) { status = 5; goto done; }
  }

  h = new (std::nothrow) NavHandle();
  if (!h) { status = 7; goto done; }
  h->mesh = dtAllocNavMesh();
  if (!h->mesh) { status = 7; goto done; }
  {
    // Ownership of navData passes to the mesh (DT_TILE_FREE_DATA).
    const dtStatus st = h->mesh->init(navData, navDataSize, DT_TILE_FREE_DATA);
    if (dtStatusFailed(st)) { status = 6; goto done; }
    navData = nullptr;
  }
  h->query = dtAllocNavMeshQuery();
  if (!h->query || dtStatusFailed(h->query->init(h->mesh, kMaxQueryNodes))) { status = 7; goto done; }
  *out = h;
  h = nullptr;
  status = 0;

done:
  if (navData) dtFree(navData);
  free_nav(h);
  std::free(areas);
  delete solid;
  delete chf;
  delete cset;
  delete pmesh;
  delete dmesh;
  return status;
}

}  // namespace

// ---- lifecycle -------------------------------------------------------------------------------

RN_EXPORT int rn_build(const float* verts, int nv, const int* tris, int nt, const float* params, void** out) {
  NavHandle* h = nullptr;
  const int st = build_solo(verts, nv, tris, nt, params, &h);
  if (st == 0) *out = h;
  return st;
}

RN_EXPORT void rn_destroy(void* handle) { free_nav(static_cast<NavHandle*>(handle)); }

RN_EXPORT void* rn_alloc(size_t size) { return std::malloc(size ? size : 1); }
RN_EXPORT void rn_free(void* p) { std::free(p); }

// ---- queries ---------------------------------------------------------------------------------

// Nearest walkable polygon within `halfExtents` of `center`. Writes the polygon ref (0 if none) and
// the closest point on it. Returns a dtStatus (check dtStatusSucceed/Failed bits in JS).
RN_EXPORT unsigned int rn_nearest_poly(void* handle, const float* center, const float* halfExtents,
                                       uint32_t* outRef, float* outPoint) {
  auto* h = static_cast<NavHandle*>(handle);
  if (!h || !h->query || !center || !halfExtents || !outRef || !outPoint) return DT_FAILURE | DT_INVALID_PARAM;
  dtPolyRef ref = 0;
  const dtStatus st = h->query->findNearestPoly(center, halfExtents, &h->filter, &ref, outPoint);
  *outRef = static_cast<uint32_t>(ref);
  return st;
}

// Path from start to end. Writes up to maxPoints straight-path points (x,y,z each) into outPoints and
// the count into *outCount. Returns the dtStatus of the query. A partial path still returns the points
// it found, flagged DT_PARTIAL_RESULT. Unreachable goals return DT_FAILURE with no points.
RN_EXPORT unsigned int rn_find_path(void* handle, const float* start, const float* end,
                                    float* outPoints, int maxPoints, int* outCount) {
  auto* h = static_cast<NavHandle*>(handle);
  if (!h || !h->query || !start || !end || !outPoints || !outCount || maxPoints < 1) return DT_FAILURE | DT_INVALID_PARAM;
  *outCount = 0;
  const float ext[3] = {2.f, 4.f, 2.f};
  dtPolyRef sRef = 0, eRef = 0;
  float sPt[3], ePt[3];
  dtStatus st = h->query->findNearestPoly(start, ext, &h->filter, &sRef, sPt);
  if (dtStatusFailed(st) || sRef == 0) return DT_FAILURE | DT_INVALID_PARAM;
  st = h->query->findNearestPoly(end, ext, &h->filter, &eRef, ePt);
  if (dtStatusFailed(st) || eRef == 0) return DT_FAILURE | DT_INVALID_PARAM;

  constexpr int kMaxPolys = 256;
  dtPolyRef polys[kMaxPolys];
  int npolys = 0;
  st = h->query->findPath(sRef, eRef, sPt, ePt, &h->filter, polys, &npolys, kMaxPolys);
  if (dtStatusFailed(st) || npolys == 0) return dtStatusFailed(st) ? st : (DT_FAILURE | DT_INVALID_PARAM);

  float straight[256 * 3];
  unsigned char flags[256];
  dtPolyRef refs[256];
  int nstraight = 0;
  dtStatus st2 = h->query->findStraightPath(sPt, ePt, polys, npolys, straight, flags, refs, &nstraight, 256, 0);
  if (dtStatusFailed(st2)) return st2;
  const int n = nstraight < maxPoints ? nstraight : maxPoints;
  std::memcpy(outPoints, straight, sizeof(float) * 3 * static_cast<size_t>(n));
  *outCount = n;
  return st | st2;
}

// ---- serialization ---------------------------------------------------------------------------
// Layout (little-endian, 4-byte words): magic, version, orig[3] (float), tileWidth, tileHeight (float),
// maxPolys (int), dataSize (int), then dataSize bytes of Detour tile data.

RN_EXPORT int rn_export_size(void* handle) {
  auto* h = static_cast<NavHandle*>(handle);
  if (!h || !h->mesh) return 0;
  const dtMeshTile* tile = static_cast<const dtNavMesh*>(h->mesh)->getTile(0);
  if (!tile || !tile->header) return 0;
  return 4 * 9 + tile->dataSize;
}

RN_EXPORT int rn_export(void* handle, unsigned char* out, int capacity) {
  auto* h = static_cast<NavHandle*>(handle);
  const int need = rn_export_size(handle);
  if (!h || need == 0 || !out || capacity < need) return 0;
  const dtMeshTile* tile = static_cast<const dtNavMesh*>(h->mesh)->getTile(0);
  const dtNavMeshParams* params = h->mesh->getParams();
  uint32_t words[9];
  words[0] = kMagic;
  words[1] = kVersion;
  std::memcpy(&words[2], params->orig, 12);
  std::memcpy(&words[5], &params->tileWidth, 4);
  std::memcpy(&words[6], &params->tileHeight, 4);
  words[7] = static_cast<uint32_t>(params->maxPolys);
  words[8] = static_cast<uint32_t>(tile->dataSize);
  std::memcpy(out, words, sizeof(words));
  std::memcpy(out + sizeof(words), tile->data, static_cast<size_t>(tile->dataSize));
  return need;
}

// Loads a navmesh exported by rn_export. Returns a status (0 ok, 1 invalid bytes, 6 init failed, 7 OOM).
RN_EXPORT int rn_load(const unsigned char* data, int size, void** out) {
  if (!data || !out || size < 36) return 1;
  uint32_t words[9];
  std::memcpy(words, data, sizeof(words));
  if (words[0] != kMagic || words[1] != kVersion) return 1;
  const int dataSize = static_cast<int>(words[8]);
  if (dataSize <= 0 || 36 + dataSize != size) return 1;

  dtNavMeshParams params;
  std::memset(&params, 0, sizeof(params));
  std::memcpy(params.orig, &words[2], 12);
  std::memcpy(&params.tileWidth, &words[5], 4);
  std::memcpy(&params.tileHeight, &words[6], 4);
  params.maxTiles = 1;
  params.maxPolys = static_cast<int>(words[7]);

  auto* h = new (std::nothrow) NavHandle();
  if (!h) return 7;
  h->mesh = dtAllocNavMesh();
  if (!h->mesh) { delete h; return 7; }
  if (dtStatusFailed(h->mesh->init(&params))) { free_nav(h); return 6; }
  // Copy the tile data into memory the mesh will own and free (dtAlloc matches dtFree).
  unsigned char* copy = static_cast<unsigned char*>(dtAlloc(static_cast<size_t>(dataSize), DT_ALLOC_PERM));
  if (!copy) { free_nav(h); return 7; }
  std::memcpy(copy, data + 36, static_cast<size_t>(dataSize));
  if (dtStatusFailed(h->mesh->addTile(copy, dataSize, DT_TILE_FREE_DATA, 0, nullptr))) {
    dtFree(copy);
    free_nav(h);
    return 6;
  }
  h->query = dtAllocNavMeshQuery();
  if (!h->query || dtStatusFailed(h->query->init(h->mesh, kMaxQueryNodes))) { free_nav(h); return 7; }
  *out = h;
  return 0;
}
