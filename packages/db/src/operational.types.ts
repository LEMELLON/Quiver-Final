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
  public: {
    Tables: {
      aqg_runs: {
        Row: {
          created_at: string
          dw_synced_at: string | null
          generated_count: number
          generation_version: string
          id: string
          latency_ms: number | null
          model_id: string
          prompt_template_version: string
          provider: string
          quiz_id: string | null
          raw_context_excerpt: string | null
          retrieved_chunk_ids: string[]
          status: string
          user_id: string | null
          verified_count: number
        }
        Insert: {
          created_at?: string
          dw_synced_at?: string | null
          generated_count?: number
          generation_version: string
          id?: string
          latency_ms?: number | null
          model_id: string
          prompt_template_version: string
          provider: string
          quiz_id?: string | null
          raw_context_excerpt?: string | null
          retrieved_chunk_ids?: string[]
          status?: string
          user_id?: string | null
          verified_count?: number
        }
        Update: {
          created_at?: string
          dw_synced_at?: string | null
          generated_count?: number
          generation_version?: string
          id?: string
          latency_ms?: number | null
          model_id?: string
          prompt_template_version?: string
          provider?: string
          quiz_id?: string | null
          raw_context_excerpt?: string | null
          retrieved_chunk_ids?: string[]
          status?: string
          user_id?: string | null
          verified_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "aqg_runs_quiz_id_fkey"
            columns: ["quiz_id"]
            isOneToOne: false
            referencedRelation: "quizzes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "aqg_runs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      concept_senses: {
        Row: {
          canonical_definition: string
          centroid: string | null
          created_at: string
          id: string
          label: string | null
          normalized_term: string
          sense_cluster_id: number
          subject_id: string
        }
        Insert: {
          canonical_definition: string
          centroid?: string | null
          created_at?: string
          id?: string
          label?: string | null
          normalized_term: string
          sense_cluster_id?: number
          subject_id: string
        }
        Update: {
          canonical_definition?: string
          centroid?: string | null
          created_at?: string
          id?: string
          label?: string | null
          normalized_term?: string
          sense_cluster_id?: number
          subject_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "concept_senses_subject_id_fkey"
            columns: ["subject_id"]
            isOneToOne: false
            referencedRelation: "subjects"
            referencedColumns: ["id"]
          },
        ]
      }
      feature_event_outbox: {
        Row: {
          created_at: string
          dw_synced_at: string | null
          event_name: string
          id: string
          payload: Json
          route: string | null
          subject_id: string | null
          user_id: string | null
        }
        Insert: {
          created_at?: string
          dw_synced_at?: string | null
          event_name: string
          id?: string
          payload?: Json
          route?: string | null
          subject_id?: string | null
          user_id?: string | null
        }
        Update: {
          created_at?: string
          dw_synced_at?: string | null
          event_name?: string
          id?: string
          payload?: Json
          route?: string | null
          subject_id?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      live_participants: {
        Row: {
          current_streak: number
          id: string
          joined_at: string
          live_session_id: string
          nickname: string
          score: number
          user_id: string | null
        }
        Insert: {
          current_streak?: number
          id?: string
          joined_at?: string
          live_session_id: string
          nickname: string
          score?: number
          user_id?: string | null
        }
        Update: {
          current_streak?: number
          id?: string
          joined_at?: string
          live_session_id?: string
          nickname?: string
          score?: number
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "live_participants_live_session_id_fkey"
            columns: ["live_session_id"]
            isOneToOne: false
            referencedRelation: "live_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "live_participants_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      live_sessions: {
        Row: {
          config_json: Json
          created_at: string
          current_question_index: number
          ended_at: string | null
          host_user_id: string
          id: string
          pin_code: string
          question_started_at: string | null
          quiz_id: string
          status: string
        }
        Insert: {
          config_json?: Json
          created_at?: string
          current_question_index?: number
          ended_at?: string | null
          host_user_id: string
          id?: string
          pin_code: string
          question_started_at?: string | null
          quiz_id: string
          status?: string
        }
        Update: {
          config_json?: Json
          created_at?: string
          current_question_index?: number
          ended_at?: string | null
          host_user_id?: string
          id?: string
          pin_code?: string
          question_started_at?: string | null
          quiz_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "live_sessions_host_user_id_fkey"
            columns: ["host_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "live_sessions_quiz_id_fkey"
            columns: ["quiz_id"]
            isOneToOne: false
            referencedRelation: "quizzes"
            referencedColumns: ["id"]
          },
        ]
      }
      printable_exams: {
        Row: {
          answer_sheet_layout: Json
          created_at: string
          id: string
          qr_payload: Json
          reviewer_id: string
          version_hash: string
        }
        Insert: {
          answer_sheet_layout: Json
          created_at?: string
          id?: string
          qr_payload: Json
          reviewer_id: string
          version_hash: string
        }
        Update: {
          answer_sheet_layout?: Json
          created_at?: string
          id?: string
          qr_payload?: Json
          reviewer_id?: string
          version_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "printable_exams_reviewer_id_fkey"
            columns: ["reviewer_id"]
            isOneToOne: false
            referencedRelation: "reviewers"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          display_name: string | null
          id: string
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string
          display_name?: string | null
          id: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          display_name?: string | null
          id?: string
        }
        Relationships: []
      }
      question_attempts: {
        Row: {
          attempted_at: string
          dw_synced_at: string | null
          exam_level: number | null
          id: string
          is_correct: boolean
          is_skipped: boolean
          mode: string
          question_id: string
          session_id: string
          submitted_payload: Json | null
          tier: number | null
          time_ms: number | null
          user_id: string
          variant_id: string | null
        }
        Insert: {
          attempted_at?: string
          dw_synced_at?: string | null
          exam_level?: number | null
          id?: string
          is_correct: boolean
          is_skipped?: boolean
          mode: string
          question_id: string
          session_id: string
          submitted_payload?: Json | null
          tier?: number | null
          time_ms?: number | null
          user_id: string
          variant_id?: string | null
        }
        Update: {
          attempted_at?: string
          dw_synced_at?: string | null
          exam_level?: number | null
          id?: string
          is_correct?: boolean
          is_skipped?: boolean
          mode?: string
          question_id?: string
          session_id?: string
          submitted_payload?: Json | null
          tier?: number | null
          time_ms?: number | null
          user_id?: string
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "question_attempts_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "question_attempts_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "quiz_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "question_attempts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "question_attempts_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "question_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      question_nlp_variables: {
        Row: {
          aqg_run_id: string | null
          created_at: string
          discourse_relation: string | null
          entity_type: string | null
          generated_stem: string | null
          id: string
          modifiers: Json
          object_complement: string | null
          question_id: string
          salience_score: number | null
          sense_id: string | null
          subject_phrase: string | null
          verb_predicate: string | null
        }
        Insert: {
          aqg_run_id?: string | null
          created_at?: string
          discourse_relation?: string | null
          entity_type?: string | null
          generated_stem?: string | null
          id?: string
          modifiers?: Json
          object_complement?: string | null
          question_id: string
          salience_score?: number | null
          sense_id?: string | null
          subject_phrase?: string | null
          verb_predicate?: string | null
        }
        Update: {
          aqg_run_id?: string | null
          created_at?: string
          discourse_relation?: string | null
          entity_type?: string | null
          generated_stem?: string | null
          id?: string
          modifiers?: Json
          object_complement?: string | null
          question_id?: string
          salience_score?: number | null
          sense_id?: string | null
          subject_phrase?: string | null
          verb_predicate?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "question_nlp_variables_aqg_run_id_fkey"
            columns: ["aqg_run_id"]
            isOneToOne: false
            referencedRelation: "aqg_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "question_nlp_variables_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "question_nlp_variables_sense_id_fkey"
            columns: ["sense_id"]
            isOneToOne: false
            referencedRelation: "concept_senses"
            referencedColumns: ["id"]
          },
        ]
      }
      question_variants: {
        Row: {
          choices: Json
          created_at: string
          id: string
          is_default: boolean
          question_id: string
          question_text: string
          sort_order: number
          stem_style: string
          updated_at: string
          variant_type: string
        }
        Insert: {
          choices?: Json
          created_at?: string
          id?: string
          is_default?: boolean
          question_id: string
          question_text?: string
          sort_order?: number
          stem_style?: string
          updated_at?: string
          variant_type?: string
        }
        Update: {
          choices?: Json
          created_at?: string
          id?: string
          is_default?: boolean
          question_id?: string
          question_text?: string
          sort_order?: number
          stem_style?: string
          updated_at?: string
          variant_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "question_variants_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
        ]
      }
      questions: {
        Row: {
          answer_page: number | null
          answer_scope: string
          answer_snippet: string
          created_at: string
          definition_type: string
          id: string
          question_snippet: string
          quiz_id: string
          revision: number
          section_id: string | null
          sense_id: string | null
          sort_order: number
          source_id: string | null
          source_page: number
          source_snippet: string
          target_term: string
          tier: number
          updated_at: string
          verification_status: string
          verify_tier: number | null
        }
        Insert: {
          answer_page?: number | null
          answer_scope?: string
          answer_snippet?: string
          created_at?: string
          definition_type?: string
          id?: string
          question_snippet?: string
          quiz_id: string
          revision?: number
          section_id?: string | null
          sense_id?: string | null
          sort_order?: number
          source_id?: string | null
          source_page?: number
          source_snippet?: string
          target_term?: string
          tier?: number
          updated_at?: string
          verification_status?: string
          verify_tier?: number | null
        }
        Update: {
          answer_page?: number | null
          answer_scope?: string
          answer_snippet?: string
          created_at?: string
          definition_type?: string
          id?: string
          question_snippet?: string
          quiz_id?: string
          revision?: number
          section_id?: string | null
          sense_id?: string | null
          sort_order?: number
          source_id?: string | null
          source_page?: number
          source_snippet?: string
          target_term?: string
          tier?: number
          updated_at?: string
          verification_status?: string
          verify_tier?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "questions_quiz_id_fkey"
            columns: ["quiz_id"]
            isOneToOne: false
            referencedRelation: "quizzes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "questions_section_id_fkey"
            columns: ["section_id"]
            isOneToOne: false
            referencedRelation: "quiz_sections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "questions_sense_id_fkey"
            columns: ["sense_id"]
            isOneToOne: false
            referencedRelation: "concept_senses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "questions_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "sources"
            referencedColumns: ["id"]
          },
        ]
      }
      quiz_sections: {
        Row: {
          created_at: string
          description: string | null
          id: string
          quiz_id: string
          sort_order: number
          title: string
        }
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          quiz_id: string
          sort_order?: number
          title: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          quiz_id?: string
          sort_order?: number
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "quiz_sections_quiz_id_fkey"
            columns: ["quiz_id"]
            isOneToOne: false
            referencedRelation: "quizzes"
            referencedColumns: ["id"]
          },
        ]
      }
      quiz_sessions: {
        Row: {
          accuracy: number | null
          completed_at: string | null
          created_at: string
          elapsed_seconds: number
          exam_level: number | null
          id: string
          live_session_id: string | null
          mode: string
          quiz_id: string
          score: number
          user_id: string
        }
        Insert: {
          accuracy?: number | null
          completed_at?: string | null
          created_at?: string
          elapsed_seconds?: number
          exam_level?: number | null
          id?: string
          live_session_id?: string | null
          mode: string
          quiz_id: string
          score?: number
          user_id: string
        }
        Update: {
          accuracy?: number | null
          completed_at?: string | null
          created_at?: string
          elapsed_seconds?: number
          exam_level?: number | null
          id?: string
          live_session_id?: string | null
          mode?: string
          quiz_id?: string
          score?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "quiz_sessions_live_session_id_fkey"
            columns: ["live_session_id"]
            isOneToOne: false
            referencedRelation: "live_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quiz_sessions_quiz_id_fkey"
            columns: ["quiz_id"]
            isOneToOne: false
            referencedRelation: "quizzes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quiz_sessions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      quizzes: {
        Row: {
          created_at: string
          description: string | null
          format_version: number
          id: string
          owner_id: string | null
          revision: number
          subject_id: string
          title: string
          topic_id: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          description?: string | null
          format_version?: number
          id?: string
          owner_id?: string | null
          revision?: number
          subject_id: string
          title: string
          topic_id?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          format_version?: number
          id?: string
          owner_id?: string | null
          revision?: number
          subject_id?: string
          title?: string
          topic_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "quizzes_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quizzes_subject_id_fkey"
            columns: ["subject_id"]
            isOneToOne: false
            referencedRelation: "subjects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quizzes_topic_id_fkey"
            columns: ["topic_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id"]
          },
        ]
      }
      reviewer_elements: {
        Row: {
          element_type: string
          h: number
          id: string
          override_payload: Json
          page_index: number
          reviewer_id: string
          source_figure_id: string | null
          source_highlight_id: string | null
          source_question_id: string | null
          style_json: Json
          updated_at: string
          w: number
          x: number
          y: number
          z_index: number
        }
        Insert: {
          element_type: string
          h?: number
          id?: string
          override_payload?: Json
          page_index?: number
          reviewer_id: string
          source_figure_id?: string | null
          source_highlight_id?: string | null
          source_question_id?: string | null
          style_json?: Json
          updated_at?: string
          w?: number
          x?: number
          y?: number
          z_index?: number
        }
        Update: {
          element_type?: string
          h?: number
          id?: string
          override_payload?: Json
          page_index?: number
          reviewer_id?: string
          source_figure_id?: string | null
          source_highlight_id?: string | null
          source_question_id?: string | null
          style_json?: Json
          updated_at?: string
          w?: number
          x?: number
          y?: number
          z_index?: number
        }
        Relationships: [
          {
            foreignKeyName: "reviewer_elements_reviewer_id_fkey"
            columns: ["reviewer_id"]
            isOneToOne: false
            referencedRelation: "reviewers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reviewer_elements_source_figure_id_fkey"
            columns: ["source_figure_id"]
            isOneToOne: false
            referencedRelation: "source_figures"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reviewer_elements_source_highlight_id_fkey"
            columns: ["source_highlight_id"]
            isOneToOne: false
            referencedRelation: "standalone_highlights"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reviewer_elements_source_question_id_fkey"
            columns: ["source_question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
        ]
      }
      reviewers: {
        Row: {
          created_at: string
          id: string
          mode: string
          owner_id: string | null
          revision: number
          subject_id: string
          title: string
          topic_id: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          mode?: string
          owner_id?: string | null
          revision?: number
          subject_id: string
          title: string
          topic_id?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          mode?: string
          owner_id?: string | null
          revision?: number
          subject_id?: string
          title?: string
          topic_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "reviewers_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reviewers_subject_id_fkey"
            columns: ["subject_id"]
            isOneToOne: false
            referencedRelation: "subjects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reviewers_topic_id_fkey"
            columns: ["topic_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id"]
          },
        ]
      }
      source_chunks: {
        Row: {
          char_end: number | null
          char_start: number | null
          chunk_index: number
          content: string
          created_at: string
          embedding: string | null
          fts: unknown
          id: string
          page_no: number
          source_id: string
        }
        Insert: {
          char_end?: number | null
          char_start?: number | null
          chunk_index: number
          content: string
          created_at?: string
          embedding?: string | null
          fts?: unknown
          id?: string
          page_no: number
          source_id: string
        }
        Update: {
          char_end?: number | null
          char_start?: number | null
          chunk_index?: number
          content?: string
          created_at?: string
          embedding?: string | null
          fts?: unknown
          id?: string
          page_no?: number
          source_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "source_chunks_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "sources"
            referencedColumns: ["id"]
          },
        ]
      }
      source_figures: {
        Row: {
          bbox_json: Json | null
          caption: string | null
          created_at: string
          id: string
          page_no: number
          source_id: string
          storage_path: string
        }
        Insert: {
          bbox_json?: Json | null
          caption?: string | null
          created_at?: string
          id?: string
          page_no: number
          source_id: string
          storage_path: string
        }
        Update: {
          bbox_json?: Json | null
          caption?: string | null
          created_at?: string
          id?: string
          page_no?: number
          source_id?: string
          storage_path?: string
        }
        Relationships: [
          {
            foreignKeyName: "source_figures_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "sources"
            referencedColumns: ["id"]
          },
        ]
      }
      source_pages: {
        Row: {
          extracted_text: string
          formatted_html: string | null
          id: string
          page_no: number
          source_id: string
          text_runs_json: Json | null
        }
        Insert: {
          extracted_text?: string
          formatted_html?: string | null
          id?: string
          page_no: number
          source_id: string
          text_runs_json?: Json | null
        }
        Update: {
          extracted_text?: string
          formatted_html?: string | null
          id?: string
          page_no?: number
          source_id?: string
          text_runs_json?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "source_pages_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "sources"
            referencedColumns: ["id"]
          },
        ]
      }
      sources: {
        Row: {
          created_at: string
          filename: string
          id: string
          mime_type: string
          page_count: number
          storage_path: string
          subject_id: string
          topic_id: string | null
          uploader_id: string | null
        }
        Insert: {
          created_at?: string
          filename: string
          id?: string
          mime_type: string
          page_count?: number
          storage_path: string
          subject_id: string
          topic_id?: string | null
          uploader_id?: string | null
        }
        Update: {
          created_at?: string
          filename?: string
          id?: string
          mime_type?: string
          page_count?: number
          storage_path?: string
          subject_id?: string
          topic_id?: string | null
          uploader_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sources_subject_id_fkey"
            columns: ["subject_id"]
            isOneToOne: false
            referencedRelation: "subjects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sources_topic_id_fkey"
            columns: ["topic_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sources_uploader_id_fkey"
            columns: ["uploader_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      standalone_highlights: {
        Row: {
          color: string
          created_at: string
          id: string
          note: string | null
          page_no: number
          snippet: string
          source_id: string
          user_id: string
        }
        Insert: {
          color?: string
          created_at?: string
          id?: string
          note?: string | null
          page_no: number
          snippet: string
          source_id: string
          user_id: string
        }
        Update: {
          color?: string
          created_at?: string
          id?: string
          note?: string | null
          page_no?: number
          snippet?: string
          source_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "standalone_highlights_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "sources"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "standalone_highlights_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      study_schedule_items: {
        Row: {
          created_at: string
          id: string
          quiz_id: string | null
          reason: string
          scheduled_for: string
          status: string
          subject_id: string
          target_tier: number | null
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          quiz_id?: string | null
          reason: string
          scheduled_for: string
          status?: string
          subject_id: string
          target_tier?: number | null
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          quiz_id?: string | null
          reason?: string
          scheduled_for?: string
          status?: string
          subject_id?: string
          target_tier?: number | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "study_schedule_items_quiz_id_fkey"
            columns: ["quiz_id"]
            isOneToOne: false
            referencedRelation: "quizzes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "study_schedule_items_subject_id_fkey"
            columns: ["subject_id"]
            isOneToOne: false
            referencedRelation: "subjects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "study_schedule_items_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      subject_members: {
        Row: {
          created_at: string
          role: string
          subject_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          role: string
          subject_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          role?: string
          subject_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "subject_members_subject_id_fkey"
            columns: ["subject_id"]
            isOneToOne: false
            referencedRelation: "subjects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subject_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      subjects: {
        Row: {
          created_at: string
          description: string | null
          id: string
          owner_id: string
          title: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          owner_id: string
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          owner_id?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "subjects_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      topics: {
        Row: {
          created_at: string
          id: string
          sort_order: number
          subject_id: string
          title: string
        }
        Insert: {
          created_at?: string
          id?: string
          sort_order?: number
          subject_id: string
          title: string
        }
        Update: {
          created_at?: string
          id?: string
          sort_order?: number
          subject_id?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "topics_subject_id_fkey"
            columns: ["subject_id"]
            isOneToOne: false
            referencedRelation: "subjects"
            referencedColumns: ["id"]
          },
        ]
      }
      user_question_mastery: {
        Row: {
          fsrs_difficulty: number
          fsrs_lapses: number
          fsrs_reps: number
          fsrs_stability: number
          last_attempt_at: string | null
          next_review_at: string | null
          question_id: string
          retired_by_user: boolean
          suggest_retire: boolean
          times_correct: number
          times_seen: number
          times_skipped: number
          times_wrong: number
          total_time_ms: number
          user_id: string
        }
        Insert: {
          fsrs_difficulty?: number
          fsrs_lapses?: number
          fsrs_reps?: number
          fsrs_stability?: number
          last_attempt_at?: string | null
          next_review_at?: string | null
          question_id: string
          retired_by_user?: boolean
          suggest_retire?: boolean
          times_correct?: number
          times_seen?: number
          times_skipped?: number
          times_wrong?: number
          total_time_ms?: number
          user_id: string
        }
        Update: {
          fsrs_difficulty?: number
          fsrs_lapses?: number
          fsrs_reps?: number
          fsrs_stability?: number
          last_attempt_at?: string | null
          next_review_at?: string | null
          question_id?: string
          retired_by_user?: boolean
          suggest_retire?: boolean
          times_correct?: number
          times_seen?: number
          times_skipped?: number
          times_wrong?: number
          total_time_ms?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_question_mastery_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_question_mastery_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      advance_live_session: {
        Args: { p_live_session_id: string }
        Returns: Json
      }
      create_live_session: {
        Args: { p_quiz_id: string; p_time_limit_s?: number }
        Returns: Json
      }
      create_printable_exam: {
        Args: {
          p_question_ids: string[]
          p_quiz_id: string
          p_reviewer_id: string
        }
        Returns: Json
      }
      default_variant_id: { Args: { p_question_id: string }; Returns: string }
      exam_items_hash: {
        Args: { p_question_ids: string[]; p_quiz_id: string }
        Returns: Json
      }
      finish_session: { Args: { p_session_id: string }; Returns: Json }
      get_live_question: { Args: { p_live_session_id: string }; Returns: Json }
      get_printable_exam: { Args: { p_exam_id: string }; Returns: Json }
      get_quiz_answer_keys: {
        Args: { p_quiz_id: string }
        Returns: {
          correct_answer_index: number
          correct_answer_indices: number[]
          expected_text_answers: string[]
          grading_rubric: string
          variant_id: string
        }[]
      }
      get_taker_quiz: { Args: { p_quiz_id: string }; Returns: Json }
      grade_attempt: {
        Args: {
          p_exam_level?: number
          p_is_skipped?: boolean
          p_mode: string
          p_question_id: string
          p_selected_index?: number
          p_selected_indices?: number[]
          p_self_correct?: boolean
          p_session_id: string
          p_text_answer?: string
          p_time_ms?: number
          p_variant_id: string
        }
        Returns: Json
      }
      has_subject_role: {
        Args: { p_roles: string[]; p_subject_id: string }
        Returns: boolean
      }
      import_quiz: {
        Args: { p_payload: Json; p_subject_id: string }
        Returns: string
      }
      is_live_member: { Args: { p_live_session_id: string }; Returns: boolean }
      join_live_session: {
        Args: { p_nickname: string; p_pin: string }
        Returns: Json
      }
      list_subject_members: {
        Args: { p_subject_id: string }
        Returns: {
          display_name: string
          email: string
          role: string
          user_id: string
        }[]
      }
      live_question_order: {
        Args: { p_quiz_id: string }
        Returns: {
          position: number
          question_id: string
        }[]
      }
      match_source_chunks: {
        Args: {
          p_match_count?: number
          p_query_embedding: string
          p_query_text: string
          p_source_id: string
        }
        Returns: {
          char_end: number
          char_start: number
          content: string
          id: string
          page_no: number
          similarity: number
        }[]
      }
      quiz_question_order: {
        Args: { p_quiz_id: string }
        Returns: {
          position: number
          question_id: string
        }[]
      }
      reorder_quiz: {
        Args: { p_questions: Json; p_quiz_id: string; p_sections: Json }
        Returns: undefined
      }
      reveal_answer: {
        Args: { p_question_id: string; p_session_id: string }
        Returns: Json
      }
      save_question: {
        Args: {
          p_correct_answer_index?: number
          p_correct_answer_indices?: number[]
          p_expected_text_answers?: string[]
          p_question: Json
          p_question_id: string
          p_variant: Json
          p_variant_id: string
        }
        Returns: undefined
      }
      set_question_retired: {
        Args: { p_question_id: string; p_retired: boolean }
        Returns: undefined
      }
      show_limit: { Args: never; Returns: number }
      show_trgm: { Args: { "": string }; Returns: string[] }
      start_quiz_session: {
        Args: { p_exam_level?: number; p_mode: string; p_quiz_id: string }
        Returns: string
      }
      submit_live_answer: {
        Args: { p_live_session_id: string; p_selected_index: number }
        Returns: Json
      }
      upsert_subject_member: {
        Args: { p_email: string; p_role: string; p_subject_id: string }
        Returns: string
      }
      upsert_variant_answer_key: {
        Args: {
          p_correct_answer_index?: number
          p_correct_answer_indices?: number[]
          p_expected_text_answers?: string[]
          p_grading_rubric?: string
          p_variant_id: string
        }
        Returns: undefined
      }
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
  public: {
    Enums: {},
  },
} as const
