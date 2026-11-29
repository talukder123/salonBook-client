
import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { auth, db } from "@/lib/auth";

type UserRole = "admin" | "user";

const AUTH_ROUTES = ["/sign-in", "/sign-up"];

const ADMIN_ROUTE = "/dashboard/admin";
const CUSTOMER_ROUTE = "/dashboard/user";
const DASHBOARD_ROUTE = "/dashboard";
const SERVICE_DETAILS_ROUTE = "/services";

const isRoute = (pathname: string, route: string) => {
  return pathname === route || pathname.startsWith(`${route}/`);
};

const isServiceDetailsRoute = (pathname: string) => {
  return (
    isRoute(pathname, SERVICE_DETAILS_ROUTE) &&
    pathname.split("/").filter(Boolean).length === 2
  );
};

const getDashboardUrl = (role: UserRole) => {
  return role === "admin"
    ? ADMIN_ROUTE
    : CUSTOMER_ROUTE;
};

// Check role-based route access
const hasRouteAccess = (pathname: string, role: UserRole) => {
  if (isRoute(pathname, ADMIN_ROUTE)) {
    return role === "admin";
  }

  if (isRoute(pathname, CUSTOMER_ROUTE)) {
    return role === "user";
  }

  if (isRoute(pathname, DASHBOARD_ROUTE)) {
    return role === "user";
  }

  return true;
};

// Validate callback URL
const getSafeCallbackUrl = (
  callbackUrl: string | null,
  requestUrl: string,
  role: UserRole
) => {
  if (!callbackUrl) return null;

  try {
    const url = new URL(callbackUrl, requestUrl);

    if (
      url.origin !== new URL(requestUrl).origin ||
      !callbackUrl.startsWith("/") ||
      callbackUrl.startsWith("//") ||
      callbackUrl.includes("\\")
    ) {
      return null;
    }

    if (
      isRoute(url.pathname, "/sign-in") ||
      isRoute(url.pathname, "/sign-up") ||
      isRoute(url.pathname, "/forbidden")
    ) {
      return null;
    }

    if (!hasRouteAccess(url.pathname, role)) {
      return null;
    }

    if (url.pathname === DASHBOARD_ROUTE && role === "user") {
      return CUSTOMER_ROUTE + url.search + url.hash;
    }

    return url.pathname + url.search + url.hash;
  } catch {
    return null;
  }
};

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const isAuthRoute = AUTH_ROUTES.includes(pathname);

  const isDashboardRoute = isRoute(pathname, DASHBOARD_ROUTE);

  const isPrivateServiceDetails = isServiceDetailsRoute(pathname);

  const isPrivateRoute =
    isDashboardRoute || isPrivateServiceDetails;

  // Allow unrelated public routes
  if (!isAuthRoute && !isPrivateRoute) {
    return NextResponse.next();
  }

  // Get Better Auth session
  let session;

  try {
    session = await auth.api.getSession({
      headers: request.headers,
    });
  } catch (error) {
    console.error("Authentication check failed:", error);

    if (isPrivateRoute) {
      const signInUrl = new URL("/sign-in", request.url);

      signInUrl.searchParams.set(
        "callbackUrl",
        pathname + request.nextUrl.search
      );

      return NextResponse.redirect(signInUrl);
    }

    return NextResponse.next();
  }

  // Unauthenticated user
  if (!session?.user) {
    if (isPrivateRoute) {
      const signInUrl = new URL("/sign-in", request.url);

      signInUrl.searchParams.set(
        "callbackUrl",
        pathname + request.nextUrl.search
      );

      return NextResponse.redirect(signInUrl);
    }

    return NextResponse.next();
  }

  const user = session.user;

  let role = user.role as string;
  let isBlocked = false;

  // Get latest user status directly from MongoDB
  if (isPrivateRoute) {
    try {
      if (!ObjectId.isValid(user.id)) {
        return NextResponse.redirect(
          new URL("/sign-in", request.url)
        );
      }

      const latestUser = await db.collection("user").findOne(
        {
          _id: new ObjectId(user.id),
        },
        {
          projection: {
            role: 1,
            isBlocked: 1,
          },
        }
      );

      if (!latestUser) {
        return NextResponse.redirect(
          new URL("/sign-in", request.url)
        );
      }

      role = latestUser.role;
      isBlocked = latestUser.isBlocked === true;

    } catch (error) {
      console.error("Latest user status check failed:", error);

      return NextResponse.json(
        {
          success: false,
          message: "Unable to verify account status. Please try again.",
        },
        { status: 503 }
      );
    }
  }

  // Validate role
  if (role !== "admin" && role !== "user") {
    if (isPrivateRoute) {
      return NextResponse.redirect(
        new URL("/forbidden", request.url)
      );
    }

    return NextResponse.next();
  }

  const userRole: UserRole = role as UserRole;

  // Blocked users cannot access private routes
  if (isBlocked && isPrivateRoute) {
    const referer = request.headers.get("referer");

    let returnUrl = new URL("/", request.url);

    if (referer) {
      try {
        const previousUrl = new URL(referer);

        const isPreviousPrivateRoute =
          isRoute(previousUrl.pathname, DASHBOARD_ROUTE) ||
          isServiceDetailsRoute(previousUrl.pathname);

        const isSafeReturnUrl =
          previousUrl.origin === request.nextUrl.origin &&
          !isPreviousPrivateRoute &&
          !AUTH_ROUTES.includes(previousUrl.pathname) &&
          !isRoute(previousUrl.pathname, "/forbidden");

        if (isSafeReturnUrl) {
          returnUrl = previousUrl;
        }
      } catch {
        // Use home page as fallback
      }
    }

    returnUrl.searchParams.set("blocked", "true");

    return NextResponse.redirect(returnUrl);
  }

  // Redirect authenticated users away from auth pages
  if (isAuthRoute) {
    const callbackUrl = getSafeCallbackUrl(
      request.nextUrl.searchParams.get("callbackUrl"),
      request.url,
      userRole
    );

    return NextResponse.redirect(
      new URL(
        callbackUrl || getDashboardUrl(userRole),
        request.url
      )
    );
  }

  // Role-based route protection
  if (!hasRouteAccess(pathname, userRole)) {
    return NextResponse.redirect(
      new URL("/forbidden", request.url)
    );
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/services/:path*",
    "/sign-in",
    "/sign-up",
  ],
};