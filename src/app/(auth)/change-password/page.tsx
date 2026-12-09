"use client";

import { useDocumentTitle } from "@/hooks/use-document-title";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { Lock, Shield, Loader2, Info } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/providers/auth-provider";
import {
  toUserMessage,
  isPasswordReuseError,
  PASSWORD_REUSE_MESSAGE,
} from "@/lib/error-utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { PasswordPolicyHint } from "@/components/common/password-policy-hint";

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Current password is required"),
    newPassword: z.string().min(8, "Password must be at least 8 characters"),
    confirmPassword: z.string().min(1, "Please confirm your new password"),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

type ChangePasswordValues = z.infer<typeof changePasswordSchema>;

export default function ChangePasswordPage() {
  useDocumentTitle("Change Password");
  const router = useRouter();
  const { changePassword, logout, setupRequired } = useAuth();
  const [isLoading, setIsLoading] = useState(false);

  const form = useForm<ChangePasswordValues>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: {
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
    },
  });

  async function onSubmit(values: ChangePasswordValues) {
    setIsLoading(true);
    try {
      await changePassword(values.currentPassword, values.newPassword);
      toast.success("Password changed successfully!");
      router.push("/");
    } catch (err) {
      if (isPasswordReuseError(err)) {
        form.setError("newPassword", { message: PASSWORD_REUSE_MESSAGE });
        toast.error(PASSWORD_REUSE_MESSAGE);
      } else {
        toast.error(toUserMessage(err, "Failed to change password."));
      }
    } finally {
      setIsLoading(false);
    }
  }

  async function handleLogout() {
    // true: the browser is on its way to the identity provider (#1272)
    if (await logout()) return;
    router.push("/");
  }

  return (
    <Card className="border-0 shadow-lg">
      <CardHeader className="text-center pb-2">
        <div className={`mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl ${setupRequired ? "bg-blue-100 dark:bg-blue-950/30" : "bg-amber-100 dark:bg-amber-950/30"}`}>
          {setupRequired ? (
            <Shield className="size-7 text-blue-600 dark:text-blue-400" />
          ) : (
            <Lock className="size-7 text-amber-600 dark:text-amber-400" />
          )}
        </div>
        <CardTitle className="text-xl">{setupRequired ? "Complete Setup" : "Change Password"}</CardTitle>
        <CardDescription>
          {setupRequired
            ? "Set a secure admin password to unlock the API and complete first-time setup."
            : "Your password was auto-generated or has been reset. Please set a new password to continue."}
        </CardDescription>
        {setupRequired && (
          <div className="mt-3 flex items-start gap-2 rounded-lg bg-blue-50 px-3 py-2 text-left text-xs text-blue-700 dark:bg-blue-950/30 dark:text-blue-300">
            <Info className="mt-0.5 size-3.5 shrink-0" />
            <span>All API endpoints are locked until this step is completed.</span>
          </div>
        )}
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="currentPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Current Password</FormLabel>
                  <FormControl>
                    <Input
                      type="password"
                      placeholder="Enter current password"
                      autoComplete="current-password"
                      disabled={isLoading}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="newPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>New Password</FormLabel>
                  <FormControl>
                    <Input
                      type="password"
                      placeholder="Enter new password"
                      autoComplete="new-password"
                      disabled={isLoading}
                      {...field}
                    />
                  </FormControl>
                  <PasswordPolicyHint password={field.value} className="mt-1" />
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="confirmPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Confirm New Password</FormLabel>
                  <FormControl>
                    <Input
                      type="password"
                      placeholder="Confirm new password"
                      autoComplete="new-password"
                      disabled={isLoading}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <Button
              type="submit"
              className="w-full"
              size="lg"
              disabled={isLoading}
            >
              {isLoading ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Changing password...
                </>
              ) : (
                "Change Password"
              )}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="w-full"
              onClick={handleLogout}
              disabled={isLoading}
            >
              Logout instead
            </Button>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
