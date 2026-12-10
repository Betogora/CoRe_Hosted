export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      card_catalog: {
        Row: {
          active_variant_count: number
          active_variant_id: string | null
          anki_flag: number
          body_revision: number
          content_kind: string
          created_at: string
          deck_id: string
          deleted_at: string | null
          dependency_revision: number
          difficulty: number
          due_at: string | null
          durability_days: number | null
          edited_at: string | null
          first_reviewed_at: string | null
          front_preview: string
          has_active_variants: boolean
          has_outdated_variants: boolean
          id: string
          interval_days: number
          lapses: number
          last_again_at: string | null
          last_buried_at: string | null
          last_easy_at: string | null
          last_good_at: string | null
          last_hard_at: string | null
          last_rescheduled_at: string | null
          last_unburied_at: string | null
          leeched: boolean
          marked: boolean
          maturity_band: string
          note_id: string
          note_type_id: string | null
          prompt_ordinal: number | null
          reps: number
          reviewable: boolean
          schedule_state: string
          sort_text: string
          study_revision: number
          sync_change_id: number
          tag_keys: string[]
          updated_at: string
          user_id: string
          variant_refused: boolean
        }
        Insert: {
          active_variant_count?: number
          active_variant_id?: string | null
          anki_flag?: number
          body_revision?: number
          content_kind?: string
          created_at: string
          deck_id: string
          deleted_at?: string | null
          dependency_revision?: number
          difficulty?: number
          due_at?: string | null
          durability_days?: number | null
          edited_at?: string | null
          first_reviewed_at?: string | null
          front_preview?: string
          has_active_variants?: boolean
          has_outdated_variants?: boolean
          id: string
          interval_days?: number
          lapses?: number
          last_again_at?: string | null
          last_buried_at?: string | null
          last_easy_at?: string | null
          last_good_at?: string | null
          last_hard_at?: string | null
          last_rescheduled_at?: string | null
          last_unburied_at?: string | null
          leeched?: boolean
          marked?: boolean
          maturity_band?: string
          note_id: string
          note_type_id?: string | null
          prompt_ordinal?: number | null
          reps?: number
          reviewable?: boolean
          schedule_state?: string
          sort_text?: string
          study_revision?: number
          sync_change_id: number
          tag_keys?: string[]
          updated_at?: string
          user_id: string
          variant_refused?: boolean
        }
        Update: {
          active_variant_count?: number
          active_variant_id?: string | null
          anki_flag?: number
          body_revision?: number
          content_kind?: string
          created_at?: string
          deck_id?: string
          deleted_at?: string | null
          dependency_revision?: number
          difficulty?: number
          due_at?: string | null
          durability_days?: number | null
          edited_at?: string | null
          first_reviewed_at?: string | null
          front_preview?: string
          has_active_variants?: boolean
          has_outdated_variants?: boolean
          id?: string
          interval_days?: number
          lapses?: number
          last_again_at?: string | null
          last_buried_at?: string | null
          last_easy_at?: string | null
          last_good_at?: string | null
          last_hard_at?: string | null
          last_rescheduled_at?: string | null
          last_unburied_at?: string | null
          leeched?: boolean
          marked?: boolean
          maturity_band?: string
          note_id?: string
          note_type_id?: string | null
          prompt_ordinal?: number | null
          reps?: number
          reviewable?: boolean
          schedule_state?: string
          sort_text?: string
          study_revision?: number
          sync_change_id?: number
          tag_keys?: string[]
          updated_at?: string
          user_id?: string
          variant_refused?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "card_catalog_card_owner_fk"
            columns: ["user_id", "id"]
            isOneToOne: true
            referencedRelation: "cards"
            referencedColumns: ["user_id", "id"]
          },
          {
            foreignKeyName: "card_catalog_deck_owner_fk"
            columns: ["user_id", "deck_id"]
            isOneToOne: false
            referencedRelation: "decks"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      card_variants: {
        Row: {
          back: string
          card_id: string
          content_hash: string | null
          created_at: string
          deleted_at: string | null
          feedback: Json
          front: string
          id: string
          is_active: boolean
          meta: Json
          performance: Json
          quality_status: string
          revision: number
          updated_at: string
          updated_by_device_id: string | null
          user_id: string
          variant_level: number
        }
        Insert: {
          back?: string
          card_id: string
          content_hash?: string | null
          created_at?: string
          deleted_at?: string | null
          feedback?: Json
          front?: string
          id: string
          is_active?: boolean
          meta?: Json
          performance?: Json
          quality_status?: string
          revision?: number
          updated_at?: string
          updated_by_device_id?: string | null
          user_id: string
          variant_level?: number
        }
        Update: {
          back?: string
          card_id?: string
          content_hash?: string | null
          created_at?: string
          deleted_at?: string | null
          feedback?: Json
          front?: string
          id?: string
          is_active?: boolean
          meta?: Json
          performance?: Json
          quality_status?: string
          revision?: number
          updated_at?: string
          updated_by_device_id?: string | null
          user_id?: string
          variant_level?: number
        }
        Relationships: [
          {
            foreignKeyName: "card_variants_card_owner_fk"
            columns: ["user_id", "card_id"]
            isOneToOne: false
            referencedRelation: "cards"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      cards: {
        Row: {
          anki_card_id: string | null
          anki_flag: number
          created_at: string
          deck_id: string
          deleted_at: string | null
          desired_retention: number
          difficulty: number
          due_at: string
          durability_days: number | null
          first_learning_at: string | null
          graduated_at: string | null
          id: string
          interval_days: number
          interval_minutes: number | null
          is_graduated: boolean
          lapses: number
          last_learning_step_at: string | null
          last_rating: string | null
          last_reviewed_at: string | null
          learning_day_key: string | null
          learning_step_index: number
          learning_success_count: number
          leeched_at: string | null
          maturity_band: string
          note_id: string
          prompt_key: string
          reps: number
          revision: number
          source_scheduler: Json | null
          stability: number
          stability_fast: number
          state: string
          status: string
          study_revision: number
          updated_at: string
          updated_by_device_id: string | null
          user_id: string
          variant_refusal: Json | null
          variant_stage: number
        }
        Insert: {
          anki_card_id?: string | null
          anki_flag?: number
          created_at?: string
          deck_id: string
          deleted_at?: string | null
          desired_retention?: number
          difficulty?: number
          due_at: string
          durability_days?: number | null
          first_learning_at?: string | null
          graduated_at?: string | null
          id: string
          interval_days?: number
          interval_minutes?: number | null
          is_graduated?: boolean
          lapses?: number
          last_learning_step_at?: string | null
          last_rating?: string | null
          last_reviewed_at?: string | null
          learning_day_key?: string | null
          learning_step_index?: number
          learning_success_count?: number
          leeched_at?: string | null
          maturity_band?: string
          note_id: string
          prompt_key: string
          reps?: number
          revision?: number
          source_scheduler?: Json | null
          stability?: number
          stability_fast?: number
          state?: string
          status?: string
          study_revision?: number
          updated_at?: string
          updated_by_device_id?: string | null
          user_id: string
          variant_refusal?: Json | null
          variant_stage?: number
        }
        Update: {
          anki_card_id?: string | null
          anki_flag?: number
          created_at?: string
          deck_id?: string
          deleted_at?: string | null
          desired_retention?: number
          difficulty?: number
          due_at?: string
          durability_days?: number | null
          first_learning_at?: string | null
          graduated_at?: string | null
          id?: string
          interval_days?: number
          interval_minutes?: number | null
          is_graduated?: boolean
          lapses?: number
          last_learning_step_at?: string | null
          last_rating?: string | null
          last_reviewed_at?: string | null
          learning_day_key?: string | null
          learning_step_index?: number
          learning_success_count?: number
          leeched_at?: string | null
          maturity_band?: string
          note_id?: string
          prompt_key?: string
          reps?: number
          revision?: number
          source_scheduler?: Json | null
          stability?: number
          stability_fast?: number
          state?: string
          status?: string
          study_revision?: number
          updated_at?: string
          updated_by_device_id?: string | null
          user_id?: string
          variant_refusal?: Json | null
          variant_stage?: number
        }
        Relationships: [
          {
            foreignKeyName: "cards_deck_owner_fk"
            columns: ["user_id", "deck_id"]
            isOneToOne: false
            referencedRelation: "decks"
            referencedColumns: ["user_id", "id"]
          },
          {
            foreignKeyName: "cards_note_owner_fk"
            columns: ["user_id", "note_id"]
            isOneToOne: false
            referencedRelation: "notes"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      deck_study_summaries: {
        Row: {
          active_variant_count: number
          deck_id: string
          deleted_at: string | null
          learning_count: number
          mature_count: number
          new_count: number
          suspended_count: number
          sync_change_id: number
          total_count: number
          updated_at: string
          user_id: string
        }
        Insert: {
          active_variant_count?: number
          deck_id: string
          deleted_at?: string | null
          learning_count?: number
          mature_count?: number
          new_count?: number
          suspended_count?: number
          sync_change_id: number
          total_count?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          active_variant_count?: number
          deck_id?: string
          deleted_at?: string | null
          learning_count?: number
          mature_count?: number
          new_count?: number
          suspended_count?: number
          sync_change_id?: number
          total_count?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "deck_study_summaries_deck_owner_fk"
            columns: ["user_id", "deck_id"]
            isOneToOne: true
            referencedRelation: "decks"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      decks: {
        Row: {
          anki_deck_id: string | null
          created_at: string
          deck_settings: Json
          deleted_at: string | null
          description: string
          hierarchy_path: string[]
          id: string
          name: string
          parent_deck_id: string | null
          revision: number
          source: string
          sync_change_id: number
          updated_at: string
          updated_by_device_id: string | null
          user_id: string
        }
        Insert: {
          anki_deck_id?: string | null
          created_at?: string
          deck_settings?: Json
          deleted_at?: string | null
          description?: string
          hierarchy_path?: string[]
          id: string
          name: string
          parent_deck_id?: string | null
          revision?: number
          source: string
          sync_change_id?: number
          updated_at?: string
          updated_by_device_id?: string | null
          user_id: string
        }
        Update: {
          anki_deck_id?: string | null
          created_at?: string
          deck_settings?: Json
          deleted_at?: string | null
          description?: string
          hierarchy_path?: string[]
          id?: string
          name?: string
          parent_deck_id?: string | null
          revision?: number
          source?: string
          sync_change_id?: number
          updated_at?: string
          updated_by_device_id?: string | null
          user_id?: string
        }
        Relationships: []
      }
      erratum_reports: {
        Row: {
          comment: string
          context: Json
          created_at: string
          id: string
          kind: string
          release: string
          status: string
        }
        Insert: {
          comment: string
          context: Json
          created_at?: string
          id: string
          kind: string
          release: string
          status?: string
        }
        Update: {
          comment?: string
          context?: Json
          created_at?: string
          id?: string
          kind?: string
          release?: string
          status?: string
        }
        Relationships: []
      }
      learning_mind_maps: {
        Row: {
          deck_id: string
          deleted_at: string | null
          document: Json
          id: string
          revision: number
          updated_at: string
          user_id: string
        }
        Insert: {
          deck_id: string
          deleted_at?: string | null
          document: Json
          id: string
          revision?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          deck_id?: string
          deleted_at?: string | null
          document?: Json
          id?: string
          revision?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "learning_mind_maps_user_id_deck_id_fkey"
            columns: ["user_id", "deck_id"]
            isOneToOne: false
            referencedRelation: "decks"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      learning_quizzes: {
        Row: {
          deck_id: string
          deleted_at: string | null
          document: Json
          id: string
          revision: number
          updated_at: string
          user_id: string
        }
        Insert: {
          deck_id: string
          deleted_at?: string | null
          document: Json
          id: string
          revision?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          deck_id?: string
          deleted_at?: string | null
          document?: Json
          id?: string
          revision?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "learning_quizzes_user_id_deck_id_fkey"
            columns: ["user_id", "deck_id"]
            isOneToOne: false
            referencedRelation: "decks"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      learning_summaries: {
        Row: {
          deck_id: string
          deleted_at: string | null
          document: Json
          id: string
          revision: number
          updated_at: string
          user_id: string
        }
        Insert: {
          deck_id: string
          deleted_at?: string | null
          document: Json
          id: string
          revision?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          deck_id?: string
          deleted_at?: string | null
          document?: Json
          id?: string
          revision?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "learning_summaries_user_id_deck_id_fkey"
            columns: ["user_id", "deck_id"]
            isOneToOne: false
            referencedRelation: "decks"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      media_files: {
        Row: {
          created_at: string
          mime_type: string
          original_name: string
          sha1: string
          size: number
          storage_path: string
          user_id: string
        }
        Insert: {
          created_at?: string
          mime_type?: string
          original_name: string
          sha1: string
          size: number
          storage_path: string
          user_id: string
        }
        Update: {
          created_at?: string
          mime_type?: string
          original_name?: string
          sha1?: string
          size?: number
          storage_path?: string
          user_id?: string
        }
        Relationships: []
      }
      note_media: {
        Row: {
          note_id: string
          sha1: string
          user_id: string
        }
        Insert: {
          note_id: string
          sha1: string
          user_id: string
        }
        Update: {
          note_id?: string
          sha1?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "note_media_note_owner_fk"
            columns: ["user_id", "note_id"]
            isOneToOne: false
            referencedRelation: "notes"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      note_search: {
        Row: {
          deleted_at: string | null
          note_id: string
          search_fields: Json
          search_text: string
          sync_change_id: number
          updated_at: string
          user_id: string
        }
        Insert: {
          deleted_at?: string | null
          note_id: string
          search_fields?: Json
          search_text?: string
          sync_change_id?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          deleted_at?: string | null
          note_id?: string
          search_fields?: Json
          search_text?: string
          sync_change_id?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "note_search_note_owner_fk"
            columns: ["user_id", "note_id"]
            isOneToOne: true
            referencedRelation: "notes"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      note_sources: {
        Row: {
          created_at: string
          deleted_at: string | null
          fields: Json
          id: string
          note_type_source_id: string
          revision: number
          updated_at: string
          updated_by_device_id: string | null
          user_id: string
        }
        Insert: {
          created_at?: string
          deleted_at?: string | null
          fields?: Json
          id: string
          note_type_source_id: string
          revision?: number
          updated_at?: string
          updated_by_device_id?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          fields?: Json
          id?: string
          note_type_source_id?: string
          revision?: number
          updated_at?: string
          updated_by_device_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "note_sources_note_owner_fk"
            columns: ["user_id", "id"]
            isOneToOne: true
            referencedRelation: "notes"
            referencedColumns: ["user_id", "id"]
          },
          {
            foreignKeyName: "note_sources_note_type_source_owner_fk"
            columns: ["user_id", "note_type_source_id"]
            isOneToOne: false
            referencedRelation: "note_type_sources"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      note_type_sources: {
        Row: {
          anki_notetype_id: string
          created_at: string
          definition: Json
          deleted_at: string | null
          id: string
          name: string
          revision: number
          sync_change_id: number
          updated_at: string
          updated_by_device_id: string | null
          user_id: string
        }
        Insert: {
          anki_notetype_id: string
          created_at?: string
          definition?: Json
          deleted_at?: string | null
          id: string
          name: string
          revision?: number
          sync_change_id?: number
          updated_at?: string
          updated_by_device_id?: string | null
          user_id: string
        }
        Update: {
          anki_notetype_id?: string
          created_at?: string
          definition?: Json
          deleted_at?: string | null
          id?: string
          name?: string
          revision?: number
          sync_change_id?: number
          updated_at?: string
          updated_by_device_id?: string | null
          user_id?: string
        }
        Relationships: []
      }
      notes: {
        Row: {
          anki_guid: string | null
          content: Json
          content_revision: number
          created_at: string
          deleted_at: string | null
          id: string
          imported_anki_modified_at: string | null
          imported_content_revision: number | null
          imported_tags: string[] | null
          marked: boolean
          media: Json
          note_type_source_id: string | null
          revision: number
          search_fields: Json
          search_text: string
          sort_text: string
          source: string
          translator_id: string | null
          translator_version: number | null
          updated_at: string
          updated_by_device_id: string | null
          user_id: string
        }
        Insert: {
          anki_guid?: string | null
          content: Json
          content_revision?: number
          created_at?: string
          deleted_at?: string | null
          id: string
          imported_anki_modified_at?: string | null
          imported_content_revision?: number | null
          imported_tags?: string[] | null
          marked?: boolean
          media?: Json
          note_type_source_id?: string | null
          revision?: number
          search_fields?: Json
          search_text?: string
          sort_text?: string
          source: string
          translator_id?: string | null
          translator_version?: number | null
          updated_at?: string
          updated_by_device_id?: string | null
          user_id: string
        }
        Update: {
          anki_guid?: string | null
          content?: Json
          content_revision?: number
          created_at?: string
          deleted_at?: string | null
          id?: string
          imported_anki_modified_at?: string | null
          imported_content_revision?: number | null
          imported_tags?: string[] | null
          marked?: boolean
          media?: Json
          note_type_source_id?: string | null
          revision?: number
          search_fields?: Json
          search_text?: string
          sort_text?: string
          source?: string
          translator_id?: string | null
          translator_version?: number | null
          updated_at?: string
          updated_by_device_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notes_note_type_source_owner_fk"
            columns: ["user_id", "note_type_source_id"]
            isOneToOne: false
            referencedRelation: "note_type_sources"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          display_name: string | null
          email: string | null
          id: string
          onboarding_complete: boolean
          scheduler_preferences: Json
          timezone: string
          ui_preferences: Json
          updated_at: string
        }
        Insert: {
          created_at?: string
          display_name?: string | null
          email?: string | null
          id: string
          onboarding_complete?: boolean
          scheduler_preferences?: Json
          timezone?: string
          ui_preferences?: Json
          updated_at?: string
        }
        Update: {
          created_at?: string
          display_name?: string | null
          email?: string | null
          id?: string
          onboarding_complete?: boolean
          scheduler_preferences?: Json
          timezone?: string
          ui_preferences?: Json
          updated_at?: string
        }
        Relationships: []
      }
      review_events: {
        Row: {
          after_difficulty: number | null
          after_due_at: string | null
          after_interval_days: number | null
          after_interval_minutes: number | null
          after_lapses: number | null
          after_last_reviewed_at: string | null
          after_learning_step: number | null
          after_reps: number | null
          after_stability: number | null
          after_state: string | null
          answered_at: string
          before_difficulty: number | null
          before_due_at: string | null
          before_interval_days: number | null
          before_interval_minutes: number | null
          before_lapses: number | null
          before_last_reviewed_at: string | null
          before_learning_step: number | null
          before_reps: number | null
          before_stability: number | null
          before_state: string | null
          card_id: string
          created_at: string
          created_by_device_id: string | null
          deck_id: string
          flags: Json
          id: string
          rating: string
          response_time_ms: number | null
          retention_first: boolean
          statistics_category: string
          statistics_day: string
          statistics_hour: number
          statistics_interval_days: number
          user_id: string
          variant_id: string | null
        }
        Insert: {
          after_difficulty?: number | null
          after_due_at?: string | null
          after_interval_days?: number | null
          after_interval_minutes?: number | null
          after_lapses?: number | null
          after_last_reviewed_at?: string | null
          after_learning_step?: number | null
          after_reps?: number | null
          after_stability?: number | null
          after_state?: string | null
          answered_at: string
          before_difficulty?: number | null
          before_due_at?: string | null
          before_interval_days?: number | null
          before_interval_minutes?: number | null
          before_lapses?: number | null
          before_last_reviewed_at?: string | null
          before_learning_step?: number | null
          before_reps?: number | null
          before_stability?: number | null
          before_state?: string | null
          card_id: string
          created_at?: string
          created_by_device_id?: string | null
          deck_id: string
          flags?: Json
          id: string
          rating: string
          response_time_ms?: number | null
          retention_first?: boolean
          statistics_category?: string
          statistics_day?: string
          statistics_hour?: number
          statistics_interval_days?: number
          user_id: string
          variant_id?: string | null
        }
        Update: {
          after_difficulty?: number | null
          after_due_at?: string | null
          after_interval_days?: number | null
          after_interval_minutes?: number | null
          after_lapses?: number | null
          after_last_reviewed_at?: string | null
          after_learning_step?: number | null
          after_reps?: number | null
          after_stability?: number | null
          after_state?: string | null
          answered_at?: string
          before_difficulty?: number | null
          before_due_at?: string | null
          before_interval_days?: number | null
          before_interval_minutes?: number | null
          before_lapses?: number | null
          before_last_reviewed_at?: string | null
          before_learning_step?: number | null
          before_reps?: number | null
          before_stability?: number | null
          before_state?: string | null
          card_id?: string
          created_at?: string
          created_by_device_id?: string | null
          deck_id?: string
          flags?: Json
          id?: string
          rating?: string
          response_time_ms?: number | null
          retention_first?: boolean
          statistics_category?: string
          statistics_day?: string
          statistics_hour?: number
          statistics_interval_days?: number
          user_id?: string
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "review_events_card_owner_fk"
            columns: ["user_id", "card_id"]
            isOneToOne: false
            referencedRelation: "cards"
            referencedColumns: ["user_id", "id"]
          },
          {
            foreignKeyName: "review_events_deck_owner_fk"
            columns: ["user_id", "deck_id"]
            isOneToOne: false
            referencedRelation: "decks"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      review_statistics_daily: {
        Row: {
          day_key: string
          deck_id: string
          duration_learning_ms: number
          duration_mature_ms: number
          duration_ms: number
          duration_relearning_ms: number
          duration_young_ms: number
          hourly_reviews: Json
          hourly_successful: Json
          learning_count: number
          mature_count: number
          rating_counts: Json
          relearning_count: number
          retention_mature_count: number
          retention_mature_remembered: number
          retention_young_count: number
          retention_young_remembered: number
          review_count: number
          successful_count: number
          timed_count: number
          user_id: string
          young_count: number
        }
        Insert: {
          day_key: string
          deck_id: string
          duration_learning_ms?: number
          duration_mature_ms?: number
          duration_ms?: number
          duration_relearning_ms?: number
          duration_young_ms?: number
          hourly_reviews?: Json
          hourly_successful?: Json
          learning_count?: number
          mature_count?: number
          rating_counts?: Json
          relearning_count?: number
          retention_mature_count?: number
          retention_mature_remembered?: number
          retention_young_count?: number
          retention_young_remembered?: number
          review_count?: number
          successful_count?: number
          timed_count?: number
          user_id: string
          young_count?: number
        }
        Update: {
          day_key?: string
          deck_id?: string
          duration_learning_ms?: number
          duration_mature_ms?: number
          duration_ms?: number
          duration_relearning_ms?: number
          duration_young_ms?: number
          hourly_reviews?: Json
          hourly_successful?: Json
          learning_count?: number
          mature_count?: number
          rating_counts?: Json
          relearning_count?: number
          retention_mature_count?: number
          retention_mature_remembered?: number
          retention_young_count?: number
          retention_young_remembered?: number
          review_count?: number
          successful_count?: number
          timed_count?: number
          user_id?: string
          young_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "review_statistics_daily_deck_owner_fk"
            columns: ["user_id", "deck_id"]
            isOneToOne: false
            referencedRelation: "decks"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      sync_conflicts: {
        Row: {
          base_revision: number | null
          created_at: string
          entity_id: string
          entity_table: string
          id: string
          local_revision: number | null
          local_value: Json
          remote_revision: number | null
          remote_value: Json
          resolution: Json
          resolved_at: string | null
          status: string
          updated_by_device_id: string | null
          user_id: string
        }
        Insert: {
          base_revision?: number | null
          created_at?: string
          entity_id: string
          entity_table: string
          id: string
          local_revision?: number | null
          local_value?: Json
          remote_revision?: number | null
          remote_value?: Json
          resolution?: Json
          resolved_at?: string | null
          status?: string
          updated_by_device_id?: string | null
          user_id: string
        }
        Update: {
          base_revision?: number | null
          created_at?: string
          entity_id?: string
          entity_table?: string
          id?: string
          local_revision?: number | null
          local_value?: Json
          remote_revision?: number | null
          remote_value?: Json
          resolution?: Json
          resolved_at?: string | null
          status?: string
          updated_by_device_id?: string | null
          user_id?: string
        }
        Relationships: []
      }
      sync_devices: {
        Row: {
          created_at: string
          id: string
          label: string
          last_seen_at: string
          user_agent: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id: string
          label?: string
          last_seen_at?: string
          user_agent?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          label?: string
          last_seen_at?: string
          user_agent?: string
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      delete_account_deck_tree: {
        Args: { p_deck_id: string; p_deleted_at?: string; p_device_id?: string }
        Returns: Json
      }
      get_account_bootstrap: {
        Args: { p_cursor?: string; p_limit?: number; p_max_bytes?: number }
        Returns: Json
      }
      get_account_due_forecast: { Args: never; Returns: Json }
      get_account_statistics: {
        Args: {
          p_day_start_hour?: number
          p_deck_ids?: string[]
          p_from?: string
          p_time_zone?: string
          p_to?: string
        }
        Returns: Json
      }
      get_deck_offline_manifest: {
        Args: {
          p_cursor?: string
          p_deck_id: string
          p_include_total?: boolean
          p_limit?: number
        }
        Returns: Json
      }
      hydrate_account_cards: {
        Args: { p_card_ids: string[]; p_note_ids?: string[] }
        Returns: Json
      }
      list_account_card_catalog: {
        Args: {
          p_cursor?: Json
          p_deck_id: string
          p_include_total?: boolean
          p_limit?: number
          p_offset?: number
          p_query?: string
          p_sort_direction?: string
          p_sort_field?: string
          p_terms?: Json
        }
        Returns: Json
      }
      list_account_card_study_states: {
        Args: {
          p_after_card_id?: string
          p_deck_ids: string[]
          p_limit?: number
        }
        Returns: {
          active_variant_count: number
          card_id: string
          created_at: string
          deck_id: string
          difficulty: number
          due_at: string
          interval_days: number
          lapses: number
          last_rating: string
          last_reviewed_at: string
          learning_step_index: number
          note_id: string
          reps: number
          stability: number
          stability_fast: number
          state: string
          status: string
          study_revision: number
        }[]
      }
      list_account_tags: {
        Args: never
        Returns: {
          imported_count: number
          note_count: number
          tag: string
        }[]
      }
      list_releasable_media: { Args: { p_limit?: number }; Returns: Json }
      list_retranslation_candidates: {
        Args: { p_current_versions: Json; p_cursor?: string; p_limit?: number }
        Returns: Json
      }
      list_similar_notes: {
        Args: { p_limit?: number; p_note_id: string }
        Returns: {
          card_id: string
          deck_id: string
          note_id: string
          preview: string
          similarity: number
        }[]
      }
      load_reimport_targets: { Args: { p_guids: string[] }; Returns: Json }
      patch_account_profile: {
        Args: { p_insert?: Json; p_patch: Json }
        Returns: {
          created_at: string
          display_name: string | null
          email: string | null
          id: string
          onboarding_complete: boolean
          scheduler_preferences: Json
          timezone: string
          ui_preferences: Json
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "profiles"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      pull_account_catalog_delta: {
        Args: { p_cursor?: number; p_limit?: number; p_max_bytes?: number }
        Returns: Json
      }
      record_review_atomic: {
        Args: {
          p_card_id: string
          p_card_updated_at: string
          p_device_id: string
          p_event: Json
          p_study: Json
          p_variant_id: string
          p_variant_performance: Json
          p_variant_updated_at: string
        }
        Returns: Json
      }
      search_account_card_catalog: {
        Args: {
          p_deck_ids: string[]
          p_limit?: number
          p_query: string
          p_sort_direction?: string
          p_sort_field?: string
          p_terms?: Json
        }
        Returns: Json
      }
      undo_review_atomic: {
        Args: {
          p_card_id: string
          p_card_updated_at: string
          p_device_id: string
          p_event_id: string
          p_study: Json
          p_variant_id: string
          p_variant_performance: Json
          p_variant_updated_at: string
        }
        Returns: Json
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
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
