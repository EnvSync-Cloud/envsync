import { useState, useCallback, useEffect, useRef } from "react";
import { useQueryClient, useQuery, useMutation } from "@tanstack/react-query";
import { goToLogin, sdk } from "@/api";
import { deleteDeviceKey } from "@/lib/dpop-session";
import { useAuthContext } from "@/contexts/auth";
import { UpdateUserRequest } from "@envsync-cloud/envsync-ts-sdk";
import { toast } from "sonner";

interface FormData {
  firstName: string;
  lastName: string;
  email: string;
  profile_picture_url: string | null;
}

interface FormErrors {
  firstName?: string;
  lastName?: string;
  email?: string;
  profile_picture_url?: string;
}

function splitName(fullName: string | null | undefined) {
  const parts = (fullName ?? "").trim().split(/\s+/).filter(Boolean);
  return { firstName: parts[0] ?? "", lastName: parts.slice(1).join(" ") };
}

export const useUserSettings = () => {
  const { isLoading: isAuthLoading, isAuthenticated } = useAuthContext();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const authEnabled = !isAuthLoading && isAuthenticated;

  // State management
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [formData, setFormData] = useState<FormData>({
    firstName: "",
    lastName: "",
    email: "",
    profile_picture_url: null,
  });
  const [formErrors, setFormErrors] = useState<FormErrors>({});
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  // Dialog states
  const [isPasswordResetDialogOpen, setIsPasswordResetDialogOpen] =
    useState(false);
  const [isDeleteAccountDialogOpen, setIsDeleteAccountDialogOpen] =
    useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");

  // Fetch user data
  const {
    data: userData,
    isLoading,
    error,
  } = useQuery({
    queryKey: ["userInfo"],
    queryFn: async () => {
      const { user: userData } = await sdk.authentication.whoami();
      return userData;
    },
    enabled: authEnabled,
    staleTime: 5 * 60 * 1000,
    retry: 3,
  });

  const handleResetChanges = () => {
    if (userData) {
      const names = splitName(userData.full_name);
      const initialData = {
        firstName: names.firstName,
        lastName: names.lastName,
        email: userData.email || "",
        profile_picture_url: userData.profile_picture_url || null,
      };

      setFormData(initialData);
      setLogoPreview(userData.profile_picture_url || null);
      setHasUnsavedChanges(false);
    }
  };

  // Initialize form data when user data is loaded
  useEffect(handleResetChanges, [userData]);

  // Form validation
  const validateForm = useCallback((): boolean => {
    const errors: FormErrors = {};

    if (!formData.firstName.trim()) {
      errors.firstName = "First name is required";
    }

    if (!formData.email.trim()) {
      errors.email = "Email address is required";
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) {
      errors.email = "Please enter a valid email address";
    }

    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  }, [formData]);

  // Handle profile picture upload
  const handleLogoUpload = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      if (!file) return;

      // Validate file type
      if (!file.type.startsWith("image/")) {
        setFormErrors((prev) => ({
          ...prev,
          profile_picture_url: "Please select an image file",
        }));
        return;
      }

      // Validate file size (max 5MB)
      if (file.size > 5 * 1024 * 1024) {
        setFormErrors((prev) => ({
          ...prev,
          profile_picture_url: "File size must be less than 5MB",
        }));
        return;
      }

      // Clear any previous errors
      setFormErrors((prev) => ({ ...prev, profile_picture_url: undefined }));

      try {
        // Create preview
        const reader = new FileReader();
        reader.onload = (e) => {
          setLogoPreview(e.target?.result as string);
        };
        reader.readAsDataURL(file);

        // Upload file
        const fileData = await sdk.fileUpload.uploadFile({ file });

        // Update form data
        setFormData((prev) => ({
          ...prev,
          profile_picture_url: fileData.s3_url,
        }));

        setHasUnsavedChanges(true);
      } catch (error) {
        console.error("Profile picture upload failed:", error);
        setFormErrors((prev) => ({
          ...prev,
          profile_picture_url:
            "Failed to upload profile picture. Please try again.",
        }));
        setLogoPreview(formData.profile_picture_url);
      }
    },
    [formData.profile_picture_url]
  );

  // Handle profile picture removal
  const handleLogoRemove = useCallback(() => {
    setLogoPreview(null);
    setFormData((prev) => ({ ...prev, profile_picture_url: null }));
    setHasUnsavedChanges(true);

    // Clear file input
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }, []);

  // Handle form input changes
  const handleInputChange = useCallback(
    (field: keyof FormData, value: string) => {
      setFormData((prev) => ({ ...prev, [field]: value }));
      setHasUnsavedChanges(true);

      // Clear field error when user starts typing
      if (formErrors[field]) {
        setFormErrors((prev) => ({ ...prev, [field]: undefined }));
      }
    },
    [formErrors]
  );

  // Mutation to update user settings
  const updateUserSettings = useMutation({
    mutationFn: async (settings: UpdateUserRequest) => {
      if (!userData?.id) throw new Error("User ID not found");
      return await sdk.users.updateUser(userData.id, settings);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["userInfo"] });
      setHasUnsavedChanges(false);
      toast.success("Profile updated successfully");
    },
    onError: (error) => {
      console.error("Failed to update user settings:", error);
      toast.error("Failed to update profile. Please try again.");
    },
  });

  // Mutation to reset password
  const resetPasswordMutation = useMutation({
    mutationFn: async () => {
      if (!userData?.id) throw new Error("User ID not found");
      return await sdk.users.updatePassword(userData.id);
    },
    onSuccess: () => {
      setIsPasswordResetDialogOpen(false);
    },
    onError: (error) => {
      console.error("Failed to reset password:", error);
    },
  });

  // Mutation for deleting user account
  const deleteUserMutation = useMutation({
    mutationFn: async () => {
      if (!userData?.id) throw new Error("User ID not found");
      return await sdk.users.deleteUser(userData.id);
    },
    onSuccess: async () => {
      // Drop the DPoP device key so the still-valid-in-memory access token cannot
      // suppress navigation, then force the auth-entry hop regardless of the local
      // cache. Server-side deletion revokes the directory record; local state has
      // to follow or the UI keeps rendering the deleted account's cached profile.
      await deleteDeviceKey().catch(() => undefined);
      await goToLogin();
    },
    onError: (error) => {
      console.error("Failed to delete user account:", error);
    },
  });

  // Handle form submission
  const handleSaveChanges = useCallback(() => {
    if (!validateForm()) return;

    const firstName = formData.firstName.trim();
    const lastName = formData.lastName.trim();
    const updateData = {
      full_name: [firstName, lastName].filter(Boolean).join(" "),
      first_name: firstName,
      last_name: lastName,
      email: formData.email.trim(),
    } as UpdateUserRequest;

    if (formData.profile_picture_url) {
      updateData.profile_picture_url = formData.profile_picture_url;
    }

    updateUserSettings.mutate(updateData);
  }, [formData, validateForm, updateUserSettings]);

  // Handle password reset
  const handleResetPassword = useCallback(() => {
    resetPasswordMutation.mutate();
  }, [resetPasswordMutation]);

  // Handle account deletion
  const handleDeleteUser = useCallback(() => {
    if (deleteConfirmText !== userData?.email) {
      return;
    }

    deleteUserMutation.mutate();
    setIsDeleteAccountDialogOpen(false);
  }, [deleteConfirmText, userData?.email, deleteUserMutation]);

  return {
    // Data
    userData,
    isLoading,
    error,

    // Form state
    formData,
    formErrors,
    hasUnsavedChanges,
    logoPreview,

    // Dialog states
    isPasswordResetDialogOpen,
    isDeleteAccountDialogOpen,
    deleteConfirmText,

    // Refs
    fileInputRef,

    // Setters
    setIsPasswordResetDialogOpen,
    setIsDeleteAccountDialogOpen,
    setDeleteConfirmText,

    // Handlers
    handleInputChange,
    handleLogoUpload,
    handleLogoRemove,
    handleSaveChanges,
    handleResetPassword,
    handleDeleteUser,
    handleResetChanges,

    // Mutations
    updateUserSettings,
    resetPasswordMutation,
    deleteUserMutation,

    // Validation
    validateForm,
  };
};
