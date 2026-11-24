export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  admin_ops: {
    Tables: {
      admin_audit_logs: {
        Row: {
          action: string
          admin_user_id: string | null
          created_at: string
          id: string
          metadata: Json
          target: string | null
        }
        Insert: {
          action: string
          admin_user_id?: string | null
          created_at?: string
          id?: string
          metadata?: Json
          target?: string | null
        }
        Update: {
          action?: string
          admin_user_id?: string | null
          created_at?: string
          id?: string
          metadata?: Json
          target?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "admin_audit_logs_admin_user_id_fkey"
            columns: ["admin_user_id"]
            isOneToOne: false
            referencedRelation: "admin_users"
            referencedColumns: ["user_id"]
          },
        ]
      }
      admin_users: {
        Row: {
          created_at: string
          email: string
          role: string
          user_id: string
        }
        Insert: {
          created_at?: string
          email: string
          role?: string
          user_id: string
        }
        Update: {
          created_at?: string
          email?: string
          role?: string
          user_id?: string
        }
        Relationships: []
      }
      dw_sync_watermarks: {
        Row: {
          last_synced_at: string | null
          rows_ingested: number
          stream_name: string
        }
        Insert: {
          last_synced_at?: string | null
          rows_ingested?: number
          stream_name: string
        }
        Update: {
          last_synced_at?: string | null
          rows_ingested?: number
          stream_name?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      bump_watermarks: { Args: { p_rows: Json }; Returns: undefined }
      is_platform_admin: { Args: never; Returns: boolean }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  dw: {
    Tables: {
      dim_aqg_versions: {
        Row: {
          first_seen_at: string
          generation_version: string
          model_id: string
          notes: string | null
          prompt_template_version: string
          provider: string
        }
        Insert: {
          first_seen_at?: string
          generation_version: string
          model_id: string
          notes?: string | null
          prompt_template_version: string
          provider: string
        }
        Update: {
          first_seen_at?: string
          generation_version?: string
          model_id?: string
          notes?: string | null
          prompt_template_version?: string
          provider?: string
        }
        Relationships: []
      }
      dim_subjects: {
        Row: {
          category: string | null
          subject_id: string
          title: string
          updated_at: string
        }
        Insert: {
          category?: string | null
          subject_id: string
          title: string
          updated_at?: string
        }
        Update: {
          category?: string | null
          subject_id?: string
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      dim_users: {
        Row: {
          first_seen_at: string
          last_active_at: string
          user_hash: string
        }
        Insert: {
          first_seen_at?: string
          last_active_at?: string
          user_hash: string
        }
        Update: {
          first_seen_at?: string
          last_active_at?: string
          user_hash?: string
        }
        Relationships: []
      }
      fact_aqg_generations: {
        Row: {
          acceptance_rate: number | null
          aqg_run_id: string
          avg_teacher_edit_distance: number | null
          context_excerpt: string | null
          created_at: string
          downstream_student_accuracy: number | null
          generated_count: number
          generation_version: string
          latency_ms: number | null
          model_id: string
          nlp_variables_json: Json
          provider: string
          verified_count: number
        }
        Insert: {
          acceptance_rate?: number | null
          aqg_run_id: string
          avg_teacher_edit_distance?: number | null
          context_excerpt?: string | null
          created_at: string
          downstream_student_accuracy?: number | null
          generated_count?: number
          generation_version: string
          latency_ms?: number | null
          model_id: string
          nlp_variables_json?: Json
          provider: string
          verified_count?: number
        }
        Update: {
          acceptance_rate?: number | null
          aqg_run_id?: string
          avg_teacher_edit_distance?: number | null
          context_excerpt?: string | null
          created_at?: string
          downstream_student_accuracy?: number | null
          generated_count?: number
          generation_version?: string
          latency_ms?: number | null
          model_id?: string
          nlp_variables_json?: Json
          provider?: string
          verified_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "fact_aqg_generations_generation_version_fkey"
            columns: ["generation_version"]
            isOneToOne: false
            referencedRelation: "dim_aqg_versions"
            referencedColumns: ["generation_version"]
          },
          {
            foreignKeyName: "fact_aqg_generations_generation_version_fkey"
            columns: ["generation_version"]
            isOneToOne: false
            referencedRelation: "v_aqg_version_progress"
            referencedColumns: ["generation_version"]
          },
        ]
      }
      fact_feature_events: {
        Row: {
          event_name: string
          id: string
          occurred_at: string
          payload: Json
          route: string | null
          subject_id: string | null
          user_hash: string
        }
        Insert: {
          event_name: string
          id: string
          occurred_at: string
          payload?: Json
          route?: string | null
          subject_id?: string | null
          user_hash: string
        }
        Update: {
          event_name?: string
          id?: string
          occurred_at?: string
          payload?: Json
          route?: string | null
          subject_id?: string | null
          user_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "fact_feature_events_user_hash_fkey"
            columns: ["user_hash"]
            isOneToOne: false
            referencedRelation: "dim_users"
            referencedColumns: ["user_hash"]
          },
        ]
      }
      fact_learning_velocity: {
        Row: {
          accuracy_rate: number | null
          attempts_count: number
          avg_time_ms: number | null
          delta_accuracy_vs_prev_week: number | null
          subject_id: string
          user_hash: string
          week_start: string
        }
        Insert: {
          accuracy_rate?: number | null
          attempts_count: number
          avg_time_ms?: number | null
          delta_accuracy_vs_prev_week?: number | null
          subject_id: string
          user_hash: string
          week_start: string
        }
        Update: {
          accuracy_rate?: number | null
          attempts_count?: number
          avg_time_ms?: number | null
          delta_accuracy_vs_prev_week?: number | null
          subject_id?: string
          user_hash?: string
          week_start?: string
        }
        Relationships: []
      }
      fact_question_attempts: {
        Row: {
          id: string
          is_correct: boolean
          is_skipped: boolean
          mode: string
          occurred_at: string
          question_id: string | null
          quiz_id: string | null
          subject_id: string | null
          tier: number | null
          time_ms: number | null
          user_hash: string
        }
        Insert: {
          id: string
          is_correct: boolean
          is_skipped?: boolean
          mode: string
          occurred_at: string
          question_id?: string | null
          quiz_id?: string | null
          subject_id?: string | null
          tier?: number | null
          time_ms?: number | null
          user_hash: string
        }
        Update: {
          id?: string
          is_correct?: boolean
          is_skipped?: boolean
          mode?: string
          occurred_at?: string
          question_id?: string | null
          quiz_id?: string | null
          subject_id?: string | null
          tier?: number | null
          time_ms?: number | null
          user_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "fact_question_attempts_user_hash_fkey"
            columns: ["user_hash"]
            isOneToOne: false
            referencedRelation: "dim_users"
            referencedColumns: ["user_hash"]
          },
        ]
      }
    }
    Views: {
      v_aqg_version_progress: {
        Row: {
          avg_acceptance_rate: number | null
          avg_edit_distance: number | null
          avg_latency_ms: number | null
          avg_student_accuracy: number | null
          generation_version: string | null
          model_id: string | null
          prompt_template_version: string | null
          provider: string | null
          total_generated: number | null
          total_runs: number | null
          total_verified: number | null
          verification_rate: number | null
        }
        Relationships: []
      }
      v_learner_velocity: {
        Row: {
          active_learners: number | null
          avg_accuracy: number | null
          avg_response_ms: number | null
          avg_weekly_improvement: number | null
          total_attempts: number | null
          week_start: string | null
        }
        Relationships: []
      }
      v_top_features: {
        Row: {
          event_name: string | null
          last_seen_at: string | null
          total_events: number | null
          unique_learners: number | null
        }
        Relationships: []
      }
    }
    Functions: {
      refresh_learning_velocity: { Args: never; Returns: undefined }
      upsert_dim_users: { Args: { p_rows: Json }; Returns: undefined }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  admin_ops: {
    Enums: {},
  },
  dw: {
    Enums: {},
  },
} as const
