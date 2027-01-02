import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockRenewSession = vi.fn();
vi.mock("@/lib/sdk-client", () => ({
  getActiveInstanceBaseUrl: () => "http://localhost:8080",
  CSRF_HEADER_NAME: "X-Requested-With",
  CSRF_HEADER_VALUE: "XMLHttpRequest",
  renewSession: (...args: unknown[]) => mockRenewSession(...args),
}));

const mockListArtifacts = vi.fn();
const mockDeleteArtifact = vi.fn();
const mockCreateDownloadTicket = vi.fn();
const mockGetArtifactStats = vi.fn();
const mockGetArtifact = vi.fn();

vi.mock("@artifact-keeper/sdk", () => ({
  listArtifacts: (...args: unknown[]) => mockListArtifacts(...args),
  deleteArtifact: (...args: unknown[]) => mockDeleteArtifact(...args),
  createDownloadTicket: (...args: unknown[]) => mockCreateDownloadTicket(...args),
  getArtifactStats: (...args: unknown[]) => mockGetArtifactStats(...args),
  getArtifact: (...args: unknown[]) => mockGetArtifact(...args),
}));

describe("artifactsApi", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("list returns paginated artifacts", async () => {
    const data = { items: [{ id: "a1" }], pagination: { total: 1 } };
    mockListArtifacts.mockResolvedValue({ data, error: undefined });
    const { artifactsApi } = await import("../artifacts");
    const result = await artifactsApi.list("repo-key");
    // adaptArtifact defaults the new `analyzable` flag to true when the
    // backend omits it (artifact-keeper#2292); other unset fields ride
    // through as `undefined`, which toEqual ignores.
    expect(result.items).toEqual([{ id: "a1", analyzable: true }]);
    expect(result.pagination).toEqual({ total: 1 });
  });

  it("findRow returns the listing row of exactly this path (#1364)", async () => {
    const items = [{ id: "a1", path: "org/x.jar" }, { id: "a2", path: "org/x.jar.sha1" }];
    mockListArtifacts.mockResolvedValue({ data: { items }, error: undefined });
    const { artifactsApi } = await import("../artifacts");
    expect((await artifactsApi.findRow("m2", "org/x.jar"))?.id).toBe("a1");
    expect(mockListArtifacts).toHaveBeenCalledWith({
      path: { key: "m2" },
      query: expect.objectContaining({ path_prefix: "org/x.jar" }),
    });
    expect(await artifactsApi.findRow("m2", "org/x")).toBeUndefined();
  });

  it("list throws on error", async () => {
    mockListArtifacts.mockResolvedValue({ data: undefined, error: "fail" });
    const { artifactsApi } = await import("../artifacts");
    await expect(artifactsApi.list("repo-key")).rejects.toBe("fail");
  });

  it("list maps search param to q for backwards compat", async () => {
    mockListArtifacts.mockResolvedValue({ data: { items: [] }, error: undefined });
    const { artifactsApi } = await import("../artifacts");
    await artifactsApi.list("repo-key", { search: "test" });
    expect(mockListArtifacts).toHaveBeenCalledWith(
      expect.objectContaining({
        query: expect.objectContaining({ q: "test" }),
      })
    );
  });

  // -------------------------------------------------------------------------
  // adaptArtifact: cache metadata fields (#449 / artifact-keeper#1541)
  //
  // The backend optionally returns `cache_cached_at` and `cache_expires_at`
  // on the per-artifact metadata response. Until the SDK regenerates with
  // those fields they ride through `adaptArtifact` via a runtime cast --
  // these tests pin that the cast actually plumbs them, including the
  // null / missing edge cases that the `skip_serializing_if = "Option::is_none"`
  // backend shape produces.
  // -------------------------------------------------------------------------

  it("plumbs cache_cached_at / cache_expires_at through adaptArtifact when present", async () => {
    const items = [
      {
        id: "a1",
        repository_key: "pypi-remote",
        path: "requests/requests-2.31.0-py3-none-any.whl",
        name: "requests-2.31.0-py3-none-any.whl",
        version: "2.31.0",
        size_bytes: 62500,
        checksum_sha256: "deadbeef",
        content_type: "application/octet-stream",
        download_count: 0,
        created_at: "2026-06-01T10:00:00Z",
        cache_cached_at: "2026-06-01T10:00:00Z",
        cache_expires_at: "2026-06-02T10:00:00Z",
      },
    ];
    mockListArtifacts.mockResolvedValue({
      data: {
        items,
        pagination: { page: 1, per_page: 20, total: 1, total_pages: 1 },
      },
      error: undefined,
    });
    const { artifactsApi } = await import("../artifacts");
    const result = await artifactsApi.list("pypi-remote");
    expect(result.items[0]).toMatchObject({
      cache_cached_at: "2026-06-01T10:00:00Z",
      cache_expires_at: "2026-06-02T10:00:00Z",
    });
  });

  it("leaves cache fields undefined on adaptArtifact when omitted by the backend", async () => {
    // Backend omits the keys entirely (not null) for non-Remote repos AND
    // for Remote repos without cache metadata, thanks to
    // `#[serde(skip_serializing_if = "Option::is_none")]`. The web side
    // must surface that as `undefined` so the dialog hides the rows --
    // this test pins that contract at the API-wrapper boundary.
    mockListArtifacts.mockResolvedValue({
      data: {
        items: [
          {
            id: "a1",
            repository_key: "local-repo",
            path: "lib.jar",
            name: "lib.jar",
            size_bytes: 100,
            checksum_sha256: "x",
            content_type: "application/octet-stream",
            download_count: 0,
            created_at: "2026-06-01T10:00:00Z",
          },
        ],
        pagination: { page: 1, per_page: 20, total: 1, total_pages: 1 },
      },
      error: undefined,
    });
    const { artifactsApi } = await import("../artifacts");
    const result = await artifactsApi.list("local-repo");
    expect(result.items[0].cache_cached_at).toBeUndefined();
    expect(result.items[0].cache_expires_at).toBeUndefined();
  });

  it("normalises explicit-null cache fields to undefined on adaptArtifact", async () => {
    // Defensive: even if a future backend serialises the absent state as
    // `null` instead of dropping the keys, the wrapper should still
    // surface `undefined` so the dialog rows don't trip the truthy check.
    mockListArtifacts.mockResolvedValue({
      data: {
        items: [
          {
            id: "a1",
            repository_key: "pypi-remote",
            path: "x.whl",
            name: "x.whl",
            size_bytes: 1,
            checksum_sha256: "x",
            content_type: "application/octet-stream",
            download_count: 0,
            created_at: "2026-06-01T10:00:00Z",
            cache_cached_at: null,
            cache_expires_at: null,
          },
        ],
        pagination: { page: 1, per_page: 20, total: 1, total_pages: 1 },
      },
      error: undefined,
    });
    const { artifactsApi } = await import("../artifacts");
    const result = await artifactsApi.list("pypi-remote");
    expect(result.items[0].cache_cached_at).toBeUndefined();
    expect(result.items[0].cache_expires_at).toBeUndefined();
  });

  // -------------------------------------------------------------------------
  // adaptArtifact: analyzable flag (artifact-keeper#2292 / backend #2291)
  //
  // The backend marks proxy-cached remote artifacts `analyzable: false` (no
  // artifacts row → SBOM/scan 404). The wrapper must pass an explicit `false`
  // through and default a missing/true field to `true` so hosted artifacts and
  // pre-upgrade responses stay analyzable.
  // -------------------------------------------------------------------------

  it("passes analyzable: false through adaptArtifact for proxy-cached artifacts", async () => {
    mockListArtifacts.mockResolvedValue({
      data: {
        items: [
          {
            id: "cached-1",
            repository_key: "pypi-remote",
            path: "requests/requests-2.31.0-py3-none-any.whl",
            name: "requests-2.31.0-py3-none-any.whl",
            size_bytes: 62500,
            checksum_sha256: "deadbeef",
            content_type: "application/octet-stream",
            download_count: 0,
            created_at: "2026-06-01T10:00:00Z",
            analyzable: false,
          },
        ],
        pagination: { page: 1, per_page: 20, total: 1, total_pages: 1 },
      },
      error: undefined,
    });
    const { artifactsApi } = await import("../artifacts");
    const result = await artifactsApi.list("pypi-remote");
    expect(result.items[0].analyzable).toBe(false);
  });

  it("preserves analyzable: true through adaptArtifact for hosted artifacts", async () => {
    mockListArtifacts.mockResolvedValue({
      data: {
        items: [
          {
            id: "hosted-1",
            repository_key: "local-repo",
            path: "lib.jar",
            name: "lib.jar",
            size_bytes: 100,
            checksum_sha256: "x",
            content_type: "application/octet-stream",
            download_count: 0,
            created_at: "2026-06-01T10:00:00Z",
            analyzable: true,
          },
        ],
        pagination: { page: 1, per_page: 20, total: 1, total_pages: 1 },
      },
      error: undefined,
    });
    const { artifactsApi } = await import("../artifacts");
    const result = await artifactsApi.list("local-repo");
    expect(result.items[0].analyzable).toBe(true);
  });

  it("defaults analyzable to true on adaptArtifact when the backend omits the field", async () => {
    // Older backends / not-yet-regenerated SDK responses have no `analyzable`
    // key; the wrapper must treat that as analyzable so hosted artifacts keep
    // offering SBOM/scan (safe default matching the backend).
    mockListArtifacts.mockResolvedValue({
      data: {
        items: [
          {
            id: "legacy-1",
            repository_key: "local-repo",
            path: "old.jar",
            name: "old.jar",
            size_bytes: 100,
            checksum_sha256: "x",
            content_type: "application/octet-stream",
            download_count: 0,
            created_at: "2026-06-01T10:00:00Z",
          },
        ],
        pagination: { page: 1, per_page: 20, total: 1, total_pages: 1 },
      },
      error: undefined,
    });
    const { artifactsApi } = await import("../artifacts");
    const result = await artifactsApi.list("local-repo");
    expect(result.items[0].analyzable).toBe(true);
  });

  // -------------------------------------------------------------------------
  // listGrouped (issues #254, #330)
  // -------------------------------------------------------------------------

  describe("listGrouped (Maven component grouping #254)", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("issues GET to /api/v1/repositories/:key/artifacts with group_by=maven_component", async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(
          JSON.stringify({
            items: [],
            pagination: { page: 1, per_page: 20, total: 0, total_pages: 0 },
            components: [],
          })
        ),
      });
      global.fetch = fetchMock;

      const { artifactsApi } = await import("../artifacts");
      await artifactsApi.listGrouped("maven-releases", {
        group_by: "maven_component",
        page: 1,
        per_page: 20,
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const url = String(fetchMock.mock.calls[0][0]);
      expect(url).toContain("/api/v1/repositories/maven-releases/artifacts");
      expect(url).toContain("group_by=maven_component");
      expect(url).toContain("page=1");
      expect(url).toContain("per_page=20");
      // Send credentials so cookie auth flows through
      expect(fetchMock.mock.calls[0][1]).toEqual(
        expect.objectContaining({ credentials: "include" })
      );
    });

    it("URL-encodes the repository key", async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(
          JSON.stringify({ items: [], pagination: {} })
        ),
      });
      global.fetch = fetchMock;

      const { artifactsApi } = await import("../artifacts");
      await artifactsApi.listGrouped("repo with spaces", {});
      const url = String(fetchMock.mock.calls[0][0]);
      expect(url).toContain("/api/v1/repositories/repo%20with%20spaces/artifacts");
    });

    it("preserves the components array in the response", async () => {
      const components = [
        {
          id: "c1",
          group_id: "com.example",
          artifact_id: "lib",
          version: "1.0",
          repository_key: "maven-releases",
          format: "maven",
          size_bytes: 100,
          download_count: 0,
          created_at: "2026-01-01T00:00:00Z",
          artifact_files: ["lib-1.0.jar"],
        },
      ];
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(
          JSON.stringify({
            items: [],
            pagination: { page: 1, per_page: 20, total: 1, total_pages: 1 },
            components,
          })
        ),
      });

      const { artifactsApi } = await import("../artifacts");
      const result = await artifactsApi.listGrouped("maven-releases", {
        group_by: "maven_component",
      });
      expect(result.components).toEqual(components);
    });

    it("returns an empty items array when raw response omits items", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(
          JSON.stringify({
            pagination: { page: 1, per_page: 20, total: 0, total_pages: 0 },
          })
        ),
      });

      const { artifactsApi } = await import("../artifacts");
      const result = await artifactsApi.listGrouped("maven-releases", {});
      expect(result.items).toEqual([]);
    });

    it("throws on non-ok response", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        text: vi.fn().mockResolvedValue(""),
      });
      const { artifactsApi } = await import("../artifacts");
      await expect(
        artifactsApi.listGrouped("maven-releases", {})
      ).rejects.toThrow(/API error 500/);
    });

    it("includes path_prefix and q in the URL when provided", async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(
          JSON.stringify({ items: [], pagination: {} })
        ),
      });
      global.fetch = fetchMock;

      const { artifactsApi } = await import("../artifacts");
      await artifactsApi.listGrouped("maven-releases", {
        path_prefix: "com/example",
        q: "lib",
        group_by: "maven_component",
      });
      const url = String(fetchMock.mock.calls[0][0]);
      expect(url).toContain("path_prefix=com%2Fexample");
      expect(url).toContain("q=lib");
    });

    it("forwards count=exact so pagination.total is a real count, not a lower bound", async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(
          JSON.stringify({ items: [], pagination: {} })
        ),
      });
      global.fetch = fetchMock;

      const { artifactsApi } = await import("../artifacts");
      await artifactsApi.listGrouped("maven-releases", {
        page: 2,
        per_page: 20,
        count: "exact",
      });
      // Without `count=exact` the backend answers with `offset + rows +
      // has_more`, which the pagination bar renders as "21-40 of 41" on
      // page 2 and grows with every page (ak#2520).
      expect(String(fetchMock.mock.calls[0][0])).toContain("count=exact");
    });

    it("omits count when not requested", async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(
          JSON.stringify({ items: [], pagination: {} })
        ),
      });
      global.fetch = fetchMock;

      const { artifactsApi } = await import("../artifacts");
      await artifactsApi.listGrouped("maven-releases", { page: 1 });
      expect(String(fetchMock.mock.calls[0][0])).not.toContain("count=");
    });

    it("falls back from `list` to `listGrouped` when group_by is set", async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(
          JSON.stringify({
            items: [{ id: "a1", path: "foo.jar" }],
            pagination: { page: 1, per_page: 20, total: 1, total_pages: 1 },
            components: [],
          })
        ),
      });
      global.fetch = fetchMock;

      const { artifactsApi } = await import("../artifacts");
      const result = await artifactsApi.list("maven-releases", {
        group_by: "maven_component",
      });
      // When delegating, list() drops the components and returns items+pagination
      expect(fetchMock).toHaveBeenCalledTimes(1);
      // SDK was NOT called — direct fetch used the grouped branch
      expect(mockListArtifacts).not.toHaveBeenCalled();
      expect(result.items).toHaveLength(1);
    });
  });

  describe("listGrouped (Docker tag grouping #330 / ak#1336)", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("issues GET with group_by=docker_tag", async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(
          JSON.stringify({
            items: [],
            pagination: { page: 1, per_page: 20, total: 0, total_pages: 0 },
            docker_tags: [],
          })
        ),
      });
      global.fetch = fetchMock;

      const { artifactsApi } = await import("../artifacts");
      await artifactsApi.listGrouped("docker-local", {
        group_by: "docker_tag",
        page: 2,
        per_page: 20,
      });

      const url = String(fetchMock.mock.calls[0][0]);
      expect(url).toContain("/api/v1/repositories/docker-local/artifacts");
      expect(url).toContain("group_by=docker_tag");
      expect(url).toContain("page=2");
    });

    it("preserves the docker_tags array in the response", async () => {
      const docker_tags = [
        {
          id: "a1",
          repository_key: "docker-local",
          image: "acme/app",
          tag: "1.0.0",
          manifest_digest: "sha256:abc",
          total_size_bytes: 6000,
          layer_count: 0,
          is_index: false,
          last_pushed_at: "2026-01-01T00:00:00Z",
          scan_status: "completed",
        },
      ];
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(
          JSON.stringify({
            items: [],
            pagination: { page: 1, per_page: 20, total: 1, total_pages: 1 },
            docker_tags,
          })
        ),
      });

      const { artifactsApi } = await import("../artifacts");
      const result = await artifactsApi.listGrouped("docker-local", {
        group_by: "docker_tag",
      });
      expect(result.docker_tags).toEqual(docker_tags);
    });

    // -----------------------------------------------------------------------
    // `pagination.total` semantics on a grouped response (issue #417)
    //
    // The backend counts GROUPED UNITS, never the raw `artifacts` rows they
    // group. In artifact-keeper/backend/src/api/handlers/repositories.rs:
    //
    //   - maven_component, hosted/virtual: `count_maven_catalog_component_keys`
    //     (:5997) -> `SELECT COUNT(*) FROM (SELECT DISTINCT p.name, pv.version
    //     FROM packages p JOIN package_versions pv ...) t`
    //   - maven_component, remote/proxy: `count_maven_catalog_components`
    //     (:6267) -> `SELECT COUNT(*) FROM packages p WHERE ...`
    //   - docker_tag: `count_docker_tag_rows` (:6705) -> `SELECT COUNT(*) FROM
    //     oci_tags t WHERE ...`
    //   - no `count=exact`: `grouped_listing_total` (:6147) ->
    //     `offset + <grouped rows returned> + has_more`
    //
    // So the total is a component/tag count that is independent of both the
    // page length and the number of files per group. The wrapper must hand it
    // to the UI verbatim: recomputing it from `components.length` or
    // `docker_tags.length` would replace a repository-wide total with the
    // current page size.
    //
    // Scope: the fixtures below are authored by these tests, so they pin the
    // WRAPPER's passthrough, not the server's counting. If the backend began
    // reporting raw artifact counts, these would still pass. Closing that gap
    // needs a test in artifact-keeper against the grouped handlers (#417).
    // -----------------------------------------------------------------------

    it("passes the server component total through verbatim, independent of page length", async () => {
      // 3 components on the page, 15 files between them, 7 components in the
      // repository. Only 7 may reach the UI.
      const components = ["alpha", "beta", "gamma"].map((artifactId) => ({
        id: `${artifactId}-1`,
        group_id: "com.example",
        artifact_id: artifactId,
        version: "1.0.0",
        repository_key: "maven-releases",
        format: "maven",
        size_bytes: 100,
        download_count: 0,
        created_at: "2026-01-01T00:00:00Z",
        artifact_files: [
          `${artifactId}-1.0.0.jar`,
          `${artifactId}-1.0.0.pom`,
          `${artifactId}-1.0.0-sources.jar`,
          `${artifactId}-1.0.0-javadoc.jar`,
          `${artifactId}-1.0.0.jar.sha1`,
        ],
      }));
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(
          JSON.stringify({
            items: [],
            pagination: { page: 1, per_page: 3, total: 7, total_pages: 3 },
            components,
          })
        ),
      });

      const { artifactsApi } = await import("../artifacts");
      const result = await artifactsApi.listGrouped("maven-releases", {
        group_by: "maven_component",
        count: "exact",
        page: 1,
        per_page: 3,
      });
      expect(result.pagination.total).toBe(7);
      expect(result.pagination.total_pages).toBe(3);
      // Not the page length (3) and not the raw file count (15).
      expect(result.components).toHaveLength(3);
    });

    it("passes the server tag total through verbatim, independent of page length", async () => {
      const docker_tags = ["1.0.0", "latest"].map((t) => ({
        id: `tag-${t}`,
        repository_key: "docker-local",
        image: "acme/app",
        tag: t,
        manifest_digest: "sha256:abc",
        total_size_bytes: 6000,
        layer_count: 12,
        is_index: true,
        last_pushed_at: "2026-01-01T00:00:00Z",
        scan_status: "completed",
      }));
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(
          JSON.stringify({
            items: [],
            pagination: { page: 1, per_page: 2, total: 137, total_pages: 69 },
            docker_tags,
          })
        ),
      });

      const { artifactsApi } = await import("../artifacts");
      const result = await artifactsApi.listGrouped("docker-local", {
        group_by: "docker_tag",
        count: "exact",
        page: 1,
        per_page: 2,
      });
      expect(result.pagination.total).toBe(137);
      expect(result.docker_tags).toHaveLength(2);
    });
  });

  it("get fetches artifact metadata via fetch", async () => {
    const artifact = { id: "a1", path: "com/example/lib.jar" };
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue(artifact),
    });

    const { artifactsApi } = await import("../artifacts");
    const result = await artifactsApi.get("repo-key", "com/example/lib.jar");
    expect(result).toEqual(artifact);

    vi.restoreAllMocks();
  });

  it("get preserves path separators for the wildcard route (#444/#445)", async () => {
    // The backend route is `/:key/artifacts/*path`; encoding the whole path
    // with encodeURIComponent would turn `/` into `%2F` and 404.  Slashes
    // must survive while individual segments are still escaped.
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({ id: "a1" }),
    });
    global.fetch = fetchMock;

    const { artifactsApi } = await import("../artifacts");
    await artifactsApi.get(
      "repo-key",
      "com/example/with zip/1.0.0/with-1.0.0.zip"
    );

    const calledUrl = fetchMock.mock.calls[0][0] as string;
    expect(calledUrl).toContain(
      "/api/v1/repositories/repo-key/artifacts/com/example/with%20zip/1.0.0/with-1.0.0.zip"
    );
    expect(calledUrl).not.toContain("%2F");

    vi.restoreAllMocks();
  });

  it("get throws on non-ok response", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 404 });

    const { artifactsApi } = await import("../artifacts");
    await expect(
      artifactsApi.get("repo-key", "missing.jar")
    ).rejects.toThrow("Failed to fetch artifact: 404");

    vi.restoreAllMocks();
  });

  // -------------------------------------------------------------------------
  // origin (#914, backend artifact-keeper#4135 / #4190)
  // -------------------------------------------------------------------------

  describe("origin", () => {
    const base = { id: "a1", repository_key: "libs-release", path: "x.jar" };

    it("getById reads the artifact by id and adapts a hosted origin", async () => {
      mockGetArtifact.mockResolvedValue({
        data: { ...base, origin: { v: 1, kind: "hosted", repository_key: "libs-release" } },
        error: undefined,
      });
      const { artifactsApi } = await import("../artifacts");
      const result = await artifactsApi.getById("a1");
      expect(mockGetArtifact).toHaveBeenCalledWith({ path: { id: "a1" } });
      expect(result.origin).toEqual({
        kind: "hosted",
        raw_kind: "hosted",
        repository_key: "libs-release",
        upstream_url: undefined,
      });
    });

    it("keeps a promoted copy's source repository and upstream URL", async () => {
      mockGetArtifact.mockResolvedValue({
        data: {
          ...base,
          origin: {
            v: 1,
            kind: "proxy",
            repository_key: "npm-remote",
            upstream_url: "https://registry.npmjs.org",
          },
        },
        error: undefined,
      });
      const { artifactsApi } = await import("../artifacts");
      const result = await artifactsApi.getById("a1");
      expect(result.repository_key).toBe("libs-release");
      expect(result.origin).toEqual({
        kind: "proxy",
        raw_kind: "proxy",
        repository_key: "npm-remote",
        upstream_url: "https://registry.npmjs.org",
      });
    });

    it("degrades an unknown kind to 'unknown' and keeps the raw value", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      mockGetArtifact.mockResolvedValue({
        data: { ...base, origin: { v: 2, kind: "replication", repository_key: "edge" } },
        error: undefined,
      });
      const { artifactsApi } = await import("../artifacts");
      const result = await artifactsApi.getById("a1");
      expect(result.origin).toMatchObject({ kind: "unknown", raw_kind: "replication" });
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });

    it("getById throws the SDK error", async () => {
      mockGetArtifact.mockResolvedValue({ data: undefined, error: "nope" });
      const { artifactsApi } = await import("../artifacts");
      await expect(artifactsApi.getById("a1")).rejects.toBe("nope");
    });

    it("adaptArtifactOrigin: absent stays absent, null and malformed documents become null", async () => {
      const { adaptArtifactOrigin } = await import("../artifacts");
      expect(adaptArtifactOrigin(undefined)).toBeUndefined();
      expect(adaptArtifactOrigin(null)).toBeNull();
      expect(adaptArtifactOrigin("hosted")).toBeNull();
      expect(adaptArtifactOrigin({ kind: "hosted" })).toBeNull();
      expect(adaptArtifactOrigin({ repository_key: "r" })).toBeNull();
      expect(adaptArtifactOrigin({ kind: "", repository_key: "r" })).toBeNull();
      expect(
        adaptArtifactOrigin({ kind: "virtual", repository_key: "v", upstream_url: "" }),
      ).toEqual({ kind: "virtual", raw_kind: "virtual", repository_key: "v", upstream_url: undefined });
    });

    it("listing rows carry the backend's null origin through", async () => {
      mockListArtifacts.mockResolvedValue({
        data: { items: [{ ...base, origin: null }], pagination: { total: 1 } },
        error: undefined,
      });
      const { artifactsApi } = await import("../artifacts");
      const result = await artifactsApi.list("libs-release");
      expect(result.items[0].origin).toBeNull();
    });

    it("get (by path) adapts the origin on the metadata response", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue({
          ...base,
          origin: { v: 1, kind: "migration", repository_key: "libs-release", upstream_url: "https://nexus.example.com" },
        }),
      });
      const { artifactsApi } = await import("../artifacts");
      const result = await artifactsApi.get("libs-release", "x.jar");
      expect(result.origin).toEqual({
        kind: "migration",
        raw_kind: "migration",
        repository_key: "libs-release",
        upstream_url: "https://nexus.example.com",
      });
      vi.restoreAllMocks();
    });
  });

  it("delete calls SDK", async () => {
    mockDeleteArtifact.mockResolvedValue({ error: undefined });
    const { artifactsApi } = await import("../artifacts");
    await artifactsApi.delete("repo-key", "lib.jar");
    expect(mockDeleteArtifact).toHaveBeenCalled();
  });

  it("delete throws on error", async () => {
    mockDeleteArtifact.mockResolvedValue({ error: "fail" });
    const { artifactsApi } = await import("../artifacts");
    await expect(artifactsApi.delete("repo-key", "lib.jar")).rejects.toBe("fail");
  });

  // -------------------------------------------------------------------------
  // invalidateCache (artifact-keeper#1539 / artifact-keeper-web#446)
  // -------------------------------------------------------------------------

  describe("invalidateCache", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("issues POST to /api/v1/repositories/:key/cache/invalidate?path=...", async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(
          JSON.stringify({
            repository_key: "pypi-remote",
            path: "simple/requests/",
            invalidated: true,
          })
        ),
      });
      global.fetch = fetchMock;

      const { artifactsApi } = await import("../artifacts");
      const result = await artifactsApi.invalidateCache(
        "pypi-remote",
        "simple/requests/"
      );

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const url = String(fetchMock.mock.calls[0][0]);
      expect(url).toContain("/api/v1/repositories/pypi-remote/cache/invalidate");
      expect(url).toContain("path=simple%2Frequests%2F");
      const init = fetchMock.mock.calls[0][1];
      expect(init).toEqual(
        expect.objectContaining({
          method: "POST",
          credentials: "include",
        })
      );
      expect(result).toEqual({
        repository_key: "pypi-remote",
        path: "simple/requests/",
        invalidated: true,
      });
    });

    it("URL-encodes both the repository key and the path", async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(
          JSON.stringify({ repository_key: "x", path: "y", invalidated: true })
        ),
      });
      global.fetch = fetchMock;

      const { artifactsApi } = await import("../artifacts");
      await artifactsApi.invalidateCache("repo with spaces", "a b/c+d.tgz");
      const url = String(fetchMock.mock.calls[0][0]);
      expect(url).toContain("/api/v1/repositories/repo%20with%20spaces/cache/invalidate");
      // `path` is in the query string and must be percent-encoded so '/' and
      // '+' survive the round-trip back into the path the backend evicts.
      expect(url).toContain("path=a%20b%2Fc%2Bd.tgz");
    });

    it("throws on non-ok response (e.g. 400 for non-remote repo, 503 for missing storage)", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        text: vi.fn().mockResolvedValue(
          JSON.stringify({
            error: "VALIDATION_ERROR",
            message:
              "cache invalidation is only supported on remote (proxy) repositories",
          })
        ),
      });
      const { artifactsApi } = await import("../artifacts");
      await expect(
        artifactsApi.invalidateCache("local-only", "foo.jar")
      ).rejects.toThrow(/API error 400/);
    });
  });

  describe("downloadRefusal (#1410)", () => {
    const REASON = "Artifact download is blocked by the repository's scan policy";
    const refusalOf = async (...responses: Response[]) => {
      const fetchMock = vi.fn();
      for (const r of responses) fetchMock.mockResolvedValueOnce(r);
      vi.stubGlobal("fetch", fetchMock);
      const { artifactsApi } = await import("../artifacts");
      const refusal = await artifactsApi.downloadRefusal("/dl/a.tgz");
      vi.unstubAllGlobals();
      return { refusal, methods: fetchMock.mock.calls.map(([, init]) => init.method) };
    };

    it("reads the server's reason once HEAD is refused", async () => {
      const body = JSON.stringify({ code: "FORBIDDEN", message: REASON });
      expect(
        await refusalOf(new Response(null, { status: 403 }), new Response(body, { status: 403 })),
      ).toEqual({ refusal: REASON, methods: ["HEAD", "GET"] });
    });

    it.each([200, 302, 401, 404, 405, 500])("leaves a HEAD answered %i to the download", async (status) => {
      expect(await refusalOf(new Response(null, { status }))).toEqual({
        refusal: null,
        methods: ["HEAD"],
      });
    });

    it("is null when the request itself fails", async () => {
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
      const { artifactsApi } = await import("../artifacts");
      expect(await artifactsApi.downloadRefusal("/dl/a.tgz")).toBeNull();
      vi.unstubAllGlobals();
    });
  });

  it("getDownloadUrl returns correct URL", async () => {
    const { artifactsApi } = await import("../artifacts");
    expect(artifactsApi.getDownloadUrl("repo-key", "com/lib.jar")).toBe(
      "/api/v1/repositories/repo-key/download/com/lib.jar"
    );
  });

  it("getAbsoluteDownloadUrl returns a full, well-formed URL (#455)", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://registry.example.com");
    const { artifactsApi } = await import("../artifacts");
    const url = artifactsApi.getAbsoluteDownloadUrl("repo-key", "com/lib.jar");
    expect(url).toBe(
      "https://registry.example.com/api/v1/repositories/repo-key/download/com/lib.jar"
    );
    // Must be absolute and parseable by the URL constructor.
    expect(() => new URL(url)).not.toThrow();
    expect(new URL(url).protocol).toBe("https:");
    vi.unstubAllEnvs();
  });

  it("createDownloadTicket returns ticket string", async () => {
    mockCreateDownloadTicket.mockResolvedValue({
      data: { ticket: "tk123" },
      error: undefined,
    });
    const { artifactsApi } = await import("../artifacts");
    expect(await artifactsApi.createDownloadTicket("repo-key", "lib.jar")).toBe("tk123");
  });

  it("createDownloadTicket throws on error", async () => {
    mockCreateDownloadTicket.mockResolvedValue({ data: undefined, error: "fail" });
    const { artifactsApi } = await import("../artifacts");
    await expect(artifactsApi.createDownloadTicket("repo-key", "lib.jar")).rejects.toBe("fail");
  });

  it("createDownloadTicket binds resource_path to the absolute download request path", async () => {
    // The backend ticket middleware compares the bound resource_path against
    // request.uri().path() by byte equality, so it must be absolute and match
    // exactly what getDownloadUrl produces. Regression test for web#453.
    mockCreateDownloadTicket.mockResolvedValue({
      data: { ticket: "tk123" },
      error: undefined,
    });
    const { artifactsApi } = await import("../artifacts");
    const artifactPath = "com/example/lib/1.0/lib-1.0.jar";
    await artifactsApi.createDownloadTicket("repo-key", artifactPath);
    const expectedPath = artifactsApi.getDownloadUrl("repo-key", artifactPath);
    expect(expectedPath).toBe(
      "/api/v1/repositories/repo-key/download/com/example/lib/1.0/lib-1.0.jar"
    );
    expect(mockCreateDownloadTicket).toHaveBeenCalledWith({
      body: { purpose: "download", resource_path: expectedPath },
    });
  });

  it("uses one encoded path for the download, the copied URL and the ticket (#1403)", async () => {
    mockCreateDownloadTicket.mockResolvedValue({ data: { ticket: "tk" }, error: undefined });
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://registry.example.com");
    const { artifactsApi } = await import("../artifacts");
    const url = artifactsApi.getDownloadUrl("g", "docs/c#1 a?b+50%.txt");
    expect(url).toBe("/api/v1/repositories/g/download/docs/c%231%20a%3Fb%2B50%25.txt");
    expect(artifactsApi.getAbsoluteDownloadUrl("g", "docs/c#1 a?b+50%.txt")).toBe(
      `https://registry.example.com${url}`
    );
    await artifactsApi.createDownloadTicket("g", "docs/c#1 a?b+50%.txt");
    expect(mockCreateDownloadTicket).toHaveBeenCalledWith({
      body: { purpose: "download", resource_path: url },
    });
    vi.unstubAllEnvs();
  });

  it("createDownloadTicketForPath binds the ticket to a format route path (#1330)", async () => {
    mockCreateDownloadTicket.mockResolvedValue({ data: { ticket: "tk9" }, error: undefined });
    const { artifactsApi } = await import("../artifacts");
    const path = "/npm/npm-remote/@types/node/-/node-20.0.0.tgz";
    expect(await artifactsApi.createDownloadTicketForPath(path)).toBe("tk9");
    expect(mockCreateDownloadTicket).toHaveBeenCalledWith({
      body: { purpose: "download", resource_path: path },
    });
  });

  // ---- getStats (#472) ----

  it("getStats returns download stats for the artifact", async () => {
    const stats = {
      artifact_id: "a1",
      download_count: 7,
      first_downloaded: "2026-07-01T00:00:00Z",
      last_downloaded: "2026-08-01T12:30:00Z",
    };
    mockGetArtifactStats.mockResolvedValue({ data: stats, error: undefined });
    const { artifactsApi } = await import("../artifacts");
    await expect(artifactsApi.getStats("a1")).resolves.toEqual(stats);
    expect(mockGetArtifactStats).toHaveBeenCalledWith({ path: { id: "a1" } });
  });

  it("getStats throws on error", async () => {
    mockGetArtifactStats.mockResolvedValue({ data: undefined, error: "fail" });
    const { artifactsApi } = await import("../artifacts");
    await expect(artifactsApi.getStats("a1")).rejects.toBe("fail");
  });

  // ---- upload() via XMLHttpRequest ----

  describe("upload", () => {
    let xhrInstances: Array<Record<string, any>>;

    function mockXHR() {
      xhrInstances = [];
      function FakeXHR(this: Record<string, any>) {
        this.open = vi.fn();
        this.setRequestHeader = vi.fn();
        this.send = vi.fn();
        this.withCredentials = false;
        this.upload = { onprogress: null as any };
        this.onload = null as any;
        this.onerror = null as any;
        this.status = 0;
        this.responseText = "";
        xhrInstances.push(this);
      }
      vi.stubGlobal("XMLHttpRequest", FakeXHR);
    }

    beforeEach(() => {
      mockXHR();
    });

    it("resolves with parsed artifact on 2xx response", async () => {
      const { artifactsApi } = await import("../artifacts");
      const file = new File(["data"], "test.jar", { type: "application/java-archive" });

      const promise = artifactsApi.upload("my-repo", file);
      const xhr = xhrInstances[0];

      xhr.status = 201;
      xhr.responseText = JSON.stringify({ id: "a1", path: "test.jar" });
      xhr.onload();

      const result = await promise;
      expect(result).toEqual({ id: "a1", path: "test.jar" });
      expect(xhr.open).toHaveBeenCalledWith(
        "POST",
        "http://localhost:8080/api/v1/repositories/my-repo/artifacts"
      );
      expect(xhr.withCredentials).toBe(true);
    });

    it("appends path to FormData when provided", async () => {
      const { artifactsApi } = await import("../artifacts");
      const file = new File(["data"], "lib.jar");

      const promise = artifactsApi.upload("my-repo", file, "libs/lib-1.0.jar");
      const xhr = xhrInstances[0];

      // Verify FormData was sent with the path
      const sentFormData = xhr.send.mock.calls[0][0] as FormData;
      expect(sentFormData.get("path")).toBe("libs/lib-1.0.jar");
      expect(sentFormData.get("file")).toBeInstanceOf(File);

      xhr.status = 200;
      xhr.responseText = JSON.stringify({ id: "a2" });
      xhr.onload();

      await promise;
    });

    it("calls onProgress callback during upload", async () => {
      const { artifactsApi } = await import("../artifacts");
      const file = new File(["data"], "test.jar");
      const onProgress = vi.fn();

      const promise = artifactsApi.upload("my-repo", file, undefined, onProgress);
      const xhr = xhrInstances[0];

      // Simulate progress event
      xhr.upload.onprogress({ lengthComputable: true, loaded: 50, total: 100 });
      expect(onProgress).toHaveBeenCalledWith(50);

      xhr.upload.onprogress({ lengthComputable: true, loaded: 100, total: 100 });
      expect(onProgress).toHaveBeenCalledWith(100);

      // Non-computable events should be ignored
      xhr.upload.onprogress({ lengthComputable: false, loaded: 0, total: 0 });
      expect(onProgress).toHaveBeenCalledTimes(2);

      xhr.status = 200;
      xhr.responseText = JSON.stringify({ id: "a3" });
      xhr.onload();

      await promise;
    });

    it("rejects with 413 message for payload-too-large responses", async () => {
      const { artifactsApi } = await import("../artifacts");
      const file = new File(["data"], "huge.bin");

      const promise = artifactsApi.upload("my-repo", file);
      const xhr = xhrInstances[0];

      xhr.status = 413;
      xhr.responseText = JSON.stringify({ error: "Payload Too Large" });
      xhr.onload();

      await expect(promise).rejects.toThrow(
        "File exceeds the maximum upload size allowed by the server."
      );
    });

    it("rejects with the server's message for a storage quota refusal", async () => {
      const { artifactsApi } = await import("../artifacts");
      const { QuotaRefusalError } = await import("@/lib/quota");
      const file = new File(["data"], "lib.jar");

      const promise = artifactsApi.upload("my-repo", file);
      const xhr = xhrInstances[0];

      xhr.status = 403;
      xhr.responseText = JSON.stringify({
        code: "STORAGE_QUOTA_EXCEEDED",
        message: "Storage quota reached: new uploads are refused",
        scope: "instance",
        limit_bytes: 100,
        used_bytes: 100,
      });
      xhr.onload();

      const err = await promise.catch((e) => e);
      expect(err).toBeInstanceOf(QuotaRefusalError);
      expect(err.message).toBe("Storage quota reached: new uploads are refused");
    });

    it("rejects with server error detail on non-2xx response", async () => {
      const { artifactsApi } = await import("../artifacts");
      const file = new File(["data"], "bad.jar");

      const promise = artifactsApi.upload("my-repo", file);
      const xhr = xhrInstances[0];

      xhr.status = 400;
      xhr.responseText = JSON.stringify({ error: "Invalid artifact format" });
      xhr.onload();

      await expect(promise).rejects.toThrow("Invalid artifact format");
    });

    it("rejects with the backend message for an immutable-version 409 (#894)", async () => {
      const { artifactsApi } = await import("../artifacts");
      const file = new File(["data"], "lib-1.0.jar");

      const promise = artifactsApi.upload("my-repo", file);
      const xhr = xhrInstances[0];

      xhr.status = 409;
      xhr.responseText = JSON.stringify({
        code: "CONFLICT",
        message: "Artifact version already exists and is immutable",
      });
      xhr.onload();

      await expect(promise).rejects.toThrow(
        "Artifact version already exists and is immutable"
      );
    });

    it("rejects with message field when error field is absent", async () => {
      const { artifactsApi } = await import("../artifacts");
      const file = new File(["data"], "bad.jar");

      const promise = artifactsApi.upload("my-repo", file);
      const xhr = xhrInstances[0];

      xhr.status = 500;
      xhr.responseText = JSON.stringify({ message: "Internal server error" });
      xhr.onload();

      await expect(promise).rejects.toThrow("Internal server error");
    });

    it("rejects with generic status message when response is not JSON", async () => {
      const { artifactsApi } = await import("../artifacts");
      const file = new File(["data"], "bad.jar");

      const promise = artifactsApi.upload("my-repo", file);
      const xhr = xhrInstances[0];

      xhr.status = 502;
      xhr.responseText = "Bad Gateway";
      xhr.onload();

      await expect(promise).rejects.toThrow("Upload failed with status 502");
    });

    it.each([
      [400, "Cannot publish to a virtual repository", "Cannot publish to a virtual repository"],
      [404, "<html><body>Not Found</body></html>", "Upload failed with status 404"],
      [400, "", "Upload failed with status 400"],
    ])("takes the reason of a %i from a plain-text body only (#1448)", async (status, body, message) => {
      const { artifactsApi } = await import("../artifacts");
      const promise = artifactsApi.upload("my-repo", new File(["data"], "a.jar"));
      xhrInstances[0].status = status;
      xhrInstances[0].responseText = body;
      xhrInstances[0].onload();
      await expect(promise).rejects.toThrow(message);
    });

    it("sends the file once more after the session was refreshed (#1381)", async () => {
      mockRenewSession.mockResolvedValue(true);
      const { artifactsApi } = await import("../artifacts");
      const file = new File(["data"], "test.jar");

      const promise = artifactsApi.upload("my-repo", file, "libs/test.jar");
      xhrInstances[0].status = 401;
      xhrInstances[0].responseText = '{"error":"GUEST_ACCESS_DISABLED"}';
      await xhrInstances[0].onload();

      expect(xhrInstances).toHaveLength(2);
      const form = xhrInstances[1].send.mock.calls[0][0] as FormData;
      expect(form.get("path")).toBe("libs/test.jar");
      expect((form.get("file") as File).name).toBe("test.jar");

      // A second 401 is final.
      xhrInstances[1].status = 401;
      xhrInstances[1].responseText = '{"message":"Session ended"}';
      await xhrInstances[1].onload();
      await expect(promise).rejects.toThrow("Session ended");
      expect(xhrInstances).toHaveLength(2);
    });

    it("does not send the file again when the session cannot be refreshed", async () => {
      mockRenewSession.mockResolvedValue(false);
      const { artifactsApi } = await import("../artifacts");

      const promise = artifactsApi.upload("my-repo", new File(["data"], "test.jar"));
      xhrInstances[0].status = 401;
      xhrInstances[0].responseText = '{"message":"Sign in"}';
      xhrInstances[0].onload();

      await expect(promise).rejects.toThrow("Sign in");
      expect(xhrInstances).toHaveLength(1);
    });

    it("rejects with network error on onerror", async () => {
      const { artifactsApi } = await import("../artifacts");
      const file = new File(["data"], "test.jar");

      const promise = artifactsApi.upload("my-repo", file);
      const xhr = xhrInstances[0];

      xhr.onerror();

      await expect(promise).rejects.toThrow(
        "Upload failed. Check your network connection and try again."
      );
    });

    // #821: this XHR bypasses the SDK interceptor and `apiFetch`, so it is the
    // only place the CSRF header can be attached. Without it the backend's
    // cookie-CSRF contract refuses the POST with a 403.
    it("sends the CSRF header on the upload request", async () => {
      const { artifactsApi } = await import("../artifacts");
      const file = new File(["data"], "test.jar");

      const promise = artifactsApi.upload("my-repo", file);
      const xhr = xhrInstances[0];

      expect(xhr.setRequestHeader).toHaveBeenCalledWith(
        "X-Requested-With",
        "XMLHttpRequest"
      );

      xhr.status = 201;
      xhr.responseText = JSON.stringify({ id: "a4" });
      xhr.onload();
      await promise;
    });

    it("sets the CSRF header after open() and before send()", async () => {
      const { artifactsApi } = await import("../artifacts");
      const file = new File(["data"], "test.jar");

      const promise = artifactsApi.upload("my-repo", file);
      const xhr = xhrInstances[0];

      // setRequestHeader throws InvalidStateError before open() and is ignored
      // after send(), so the ordering is part of the contract.
      const openOrder = xhr.open.mock.invocationCallOrder[0];
      const headerOrder = xhr.setRequestHeader.mock.invocationCallOrder[0];
      const sendOrder = xhr.send.mock.invocationCallOrder[0];
      expect(headerOrder).toBeGreaterThan(openOrder);
      expect(headerOrder).toBeLessThan(sendOrder);

      xhr.status = 201;
      xhr.responseText = JSON.stringify({ id: "a5" });
      xhr.onload();
      await promise;
    });
  });
});
