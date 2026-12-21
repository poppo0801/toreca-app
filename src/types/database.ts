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
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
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
  public: {
    Tables: {
      account_eligibilities: {
        Row: {
          archived_at: string | null
          chain_id: string
          created_at: string
          household_id: string
          id: string
          memo: string
          requirement_id: string
          service_account_id: string
          state: string
          updated_at: string
          updated_by_profile_id: string | null
          valid_from: string | null
          valid_until: string | null
          verified_on: string | null
        }
        Insert: {
          archived_at?: string | null
          chain_id: string
          created_at?: string
          household_id: string
          id?: string
          memo?: string
          requirement_id: string
          service_account_id: string
          state?: string
          updated_at?: string
          updated_by_profile_id?: string | null
          valid_from?: string | null
          valid_until?: string | null
          verified_on?: string | null
        }
        Update: {
          archived_at?: string | null
          chain_id?: string
          created_at?: string
          household_id?: string
          id?: string
          memo?: string
          requirement_id?: string
          service_account_id?: string
          state?: string
          updated_at?: string
          updated_by_profile_id?: string | null
          valid_from?: string | null
          valid_until?: string | null
          verified_on?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "account_eligibilities_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_eligibilities_requirement_id_chain_id_household_id_fkey"
            columns: ["requirement_id", "chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chain_requirements"
            referencedColumns: ["id", "chain_id", "household_id"]
          },
          {
            foreignKeyName: "account_eligibilities_service_account_id_chain_id_househol_fkey"
            columns: ["service_account_id", "chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "service_accounts"
            referencedColumns: ["id", "chain_id", "household_id"]
          },
          {
            foreignKeyName: "account_eligibilities_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      address_groups: {
        Row: {
          archived_at: string | null
          created_at: string
          household_id: string
          id: string
          label: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          archived_at?: string | null
          created_at?: string
          household_id: string
          id?: string
          label: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          household_id?: string
          id?: string
          label?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "address_groups_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "address_groups_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      ai_budget_reservations: {
        Row: {
          est_jpy: number
          expires_at: string
          household_id: string
          id: string
          reserved_at: string
        }
        Insert: {
          est_jpy: number
          expires_at: string
          household_id: string
          id?: string
          reserved_at?: string
        }
        Update: {
          est_jpy?: number
          expires_at?: string
          household_id?: string
          id?: string
          reserved_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_budget_reservations_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_extraction_feedback: {
        Row: {
          adopted_count: number
          created_at: string
          engine: string
          explicit_error_count: number
          field_results: Json
          finalized_by_profile_id: string | null
          household_id: string
          id: string
          kind: string
          lottery_id: string
          model: string | null
          modified_count: number
          normalized_count: number
          prompt_version: string | null
          reason: string | null
          run_id: string
          supplemented_count: number
        }
        Insert: {
          adopted_count?: number
          created_at?: string
          engine: string
          explicit_error_count?: number
          field_results: Json
          finalized_by_profile_id?: string | null
          household_id: string
          id?: string
          kind: string
          lottery_id: string
          model?: string | null
          modified_count?: number
          normalized_count?: number
          prompt_version?: string | null
          reason?: string | null
          run_id: string
          supplemented_count?: number
        }
        Update: {
          adopted_count?: number
          created_at?: string
          engine?: string
          explicit_error_count?: number
          field_results?: Json
          finalized_by_profile_id?: string | null
          household_id?: string
          id?: string
          kind?: string
          lottery_id?: string
          model?: string | null
          modified_count?: number
          normalized_count?: number
          prompt_version?: string | null
          reason?: string | null
          run_id?: string
          supplemented_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "ai_extraction_feedback_finalized_by_profile_id_household_i_fkey"
            columns: ["finalized_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "ai_extraction_feedback_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_extraction_feedback_lottery_id_household_id_fkey"
            columns: ["lottery_id", "household_id"]
            isOneToOne: false
            referencedRelation: "lotteries"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "ai_extraction_feedback_run_id_household_id_fkey"
            columns: ["run_id", "household_id"]
            isOneToOne: false
            referencedRelation: "ai_extraction_logs"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      ai_extraction_logs: {
        Row: {
          actor_kind: string
          created_at: string
          engine: string
          extraction: Json | null
          household_id: string
          id: string
          input_tokens: number | null
          kind: string
          model: string | null
          output_tokens: number | null
          prompt_version: string | null
          source_host: string | null
          status: string
          trigger_reason: string | null
          user_id: string | null
        }
        Insert: {
          actor_kind?: string
          created_at?: string
          engine: string
          extraction?: Json | null
          household_id: string
          id?: string
          input_tokens?: number | null
          kind: string
          model?: string | null
          output_tokens?: number | null
          prompt_version?: string | null
          source_host?: string | null
          status: string
          trigger_reason?: string | null
          user_id?: string | null
        }
        Update: {
          actor_kind?: string
          created_at?: string
          engine?: string
          extraction?: Json | null
          household_id?: string
          id?: string
          input_tokens?: number | null
          kind?: string
          model?: string | null
          output_tokens?: number | null
          prompt_version?: string | null
          source_host?: string | null
          status?: string
          trigger_reason?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_extraction_logs_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_job_items: {
        Row: {
          attempts: number
          created_at: string
          dedupe_key: string | null
          error_code: string | null
          error_message: string | null
          finished_at: string | null
          household_id: string
          id: string
          image_paths: string[]
          job_id: string
          lease_until: string | null
          lottery_id: string | null
          position: number
          result: Json | null
          run_id: string | null
          source_kind: string
          source_text: string | null
          source_url: string | null
          started_at: string | null
          status: string
          updated_at: string
        }
        Insert: {
          attempts?: number
          created_at?: string
          dedupe_key?: string | null
          error_code?: string | null
          error_message?: string | null
          finished_at?: string | null
          household_id: string
          id?: string
          image_paths?: string[]
          job_id: string
          lease_until?: string | null
          lottery_id?: string | null
          position?: number
          result?: Json | null
          run_id?: string | null
          source_kind: string
          source_text?: string | null
          source_url?: string | null
          started_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          created_at?: string
          dedupe_key?: string | null
          error_code?: string | null
          error_message?: string | null
          finished_at?: string | null
          household_id?: string
          id?: string
          image_paths?: string[]
          job_id?: string
          lease_until?: string | null
          lottery_id?: string | null
          position?: number
          result?: Json | null
          run_id?: string | null
          source_kind?: string
          source_text?: string | null
          source_url?: string | null
          started_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_job_items_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_job_items_job_id_household_id_fkey"
            columns: ["job_id", "household_id"]
            isOneToOne: false
            referencedRelation: "ai_jobs"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "ai_job_items_lottery_id_household_id_fkey"
            columns: ["lottery_id", "household_id"]
            isOneToOne: false
            referencedRelation: "lotteries"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "ai_job_items_run_id_household_id_fkey"
            columns: ["run_id", "household_id"]
            isOneToOne: false
            referencedRelation: "ai_extraction_logs"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      ai_jobs: {
        Row: {
          completed_at: string | null
          created_at: string
          created_by_profile_id: string | null
          household_id: string
          id: string
          label: string
          seen_at: string | null
          status: string
          total_items: number
          updated_at: string
        }
        Insert: {
          completed_at?: string | null
          created_at?: string
          created_by_profile_id?: string | null
          household_id: string
          id?: string
          label?: string
          seen_at?: string | null
          status?: string
          total_items?: number
          updated_at?: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          created_by_profile_id?: string | null
          household_id?: string
          id?: string
          label?: string
          seen_at?: string | null
          status?: string
          total_items?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_jobs_created_by_profile_id_household_id_fkey"
            columns: ["created_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "ai_jobs_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      application_item_results: {
        Row: {
          application_id: string
          created_at: string
          household_id: string
          id: string
          lottery_item_id: string
          result_status: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          application_id: string
          created_at?: string
          household_id: string
          id?: string
          lottery_item_id: string
          result_status?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          application_id?: string
          created_at?: string
          household_id?: string
          id?: string
          lottery_item_id?: string
          result_status?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "application_item_results_application_id_household_id_fkey"
            columns: ["application_id", "household_id"]
            isOneToOne: false
            referencedRelation: "applications"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "application_item_results_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "application_item_results_lottery_item_id_household_id_fkey"
            columns: ["lottery_item_id", "household_id"]
            isOneToOne: false
            referencedRelation: "lottery_items"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "application_item_results_updated_by_profile_id_household_i_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      application_rules: {
        Row: {
          basis: string
          campaign_id: string | null
          chain_id: string | null
          confidence: string
          counts_across: string
          created_at: string
          household_id: string
          id: string
          lottery_id: string | null
          max_count: number
          memo: string
          scope_type: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          basis: string
          campaign_id?: string | null
          chain_id?: string | null
          confidence?: string
          counts_across?: string
          created_at?: string
          household_id: string
          id?: string
          lottery_id?: string | null
          max_count?: number
          memo?: string
          scope_type: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          basis?: string
          campaign_id?: string | null
          chain_id?: string | null
          confidence?: string
          counts_across?: string
          created_at?: string
          household_id?: string
          id?: string
          lottery_id?: string | null
          max_count?: number
          memo?: string
          scope_type?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "application_rules_campaign_id_household_id_fkey"
            columns: ["campaign_id", "household_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "application_rules_chain_id_household_id_fkey"
            columns: ["chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chains"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "application_rules_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "application_rules_lottery_id_household_id_fkey"
            columns: ["lottery_id", "household_id"]
            isOneToOne: false
            referencedRelation: "lotteries"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "application_rules_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      applications: {
        Row: {
          applied_item_ids: string[] | null
          applied_at: string | null
          applied_store_id: string | null
          applied_store_name: string
          applied_store_prefecture: string
          created_at: string
          fulfillment_status: string
          household_id: string
          id: string
          lottery_id: string
          origin: string
          procedure_completed_at: string | null
          result_confirmed_at: string | null
          result_status: string
          selected_item_id: string | null
          service_account_id: string
          state: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          applied_item_ids?: string[] | null
          applied_at?: string | null
          applied_store_id?: string | null
          applied_store_name?: string
          applied_store_prefecture?: string
          created_at?: string
          fulfillment_status?: string
          household_id: string
          id?: string
          lottery_id: string
          origin?: string
          procedure_completed_at?: string | null
          result_confirmed_at?: string | null
          result_status?: string
          selected_item_id?: string | null
          service_account_id: string
          state?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          applied_item_ids?: string[] | null
          applied_at?: string | null
          applied_store_id?: string | null
          applied_store_name?: string
          applied_store_prefecture?: string
          created_at?: string
          fulfillment_status?: string
          household_id?: string
          id?: string
          lottery_id?: string
          origin?: string
          procedure_completed_at?: string | null
          result_confirmed_at?: string | null
          result_status?: string
          selected_item_id?: string | null
          service_account_id?: string
          state?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "applications_applied_store_fk"
            columns: ["applied_store_id", "household_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "applications_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "applications_lottery_id_household_id_fkey"
            columns: ["lottery_id", "household_id"]
            isOneToOne: false
            referencedRelation: "lotteries"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "applications_selected_item_id_household_id_fkey"
            columns: ["selected_item_id", "household_id"]
            isOneToOne: false
            referencedRelation: "lottery_items"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "applications_service_account_id_household_id_fkey"
            columns: ["service_account_id", "household_id"]
            isOneToOne: false
            referencedRelation: "service_accounts"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "applications_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          action: string
          actor_auth_user_id: string | null
          actor_profile_id: string | null
          after_json: Json | null
          before_json: Json | null
          entity_id: string | null
          entity_type: string
          household_id: string
          id: string
          occurred_at: string
        }
        Insert: {
          action: string
          actor_auth_user_id?: string | null
          actor_profile_id?: string | null
          after_json?: Json | null
          before_json?: Json | null
          entity_id?: string | null
          entity_type: string
          household_id: string
          id?: string
          occurred_at?: string
        }
        Update: {
          action?: string
          actor_auth_user_id?: string | null
          actor_profile_id?: string | null
          after_json?: Json | null
          before_json?: Json | null
          entity_id?: string | null
          entity_type?: string
          household_id?: string
          id?: string
          occurred_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_actor_profile_id_household_id_fkey"
            columns: ["actor_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "audit_logs_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      battle_records: {
        Row: {
          archived_at: string | null
          created_at: string
          format: string
          household_id: string
          id: string
          memo: string
          my_deck: string
          op_id: string | null
          opponent: string
          opponent_deck: string
          opponent_profile_id: string | null
          played_on: string
          profile_id: string | null
          result: string
          turn_order: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          archived_at?: string | null
          created_at?: string
          format?: string
          household_id: string
          id?: string
          memo?: string
          my_deck?: string
          op_id?: string | null
          opponent?: string
          opponent_deck?: string
          opponent_profile_id?: string | null
          played_on: string
          profile_id?: string | null
          result: string
          turn_order?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          format?: string
          household_id?: string
          id?: string
          memo?: string
          my_deck?: string
          op_id?: string | null
          opponent?: string
          opponent_deck?: string
          opponent_profile_id?: string | null
          played_on?: string
          profile_id?: string | null
          result?: string
          turn_order?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "battle_records_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "battle_records_opponent_fk"
            columns: ["opponent_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "battle_records_profile_id_household_id_fkey"
            columns: ["profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "battle_records_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      box_lots: {
        Row: {
          acquired_on: string | null
          actual_unit_price: number | null
          archived_at: string | null
          chain_id: string | null
          created_at: string
          household_id: string
          id: string
          market_price_date: string | null
          market_price_source: string
          market_unit_price: number | null
          note: string
          product_id: string
          purchase_item_id: string | null
          source_kind: string
          store_id: string | null
          store_label: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          acquired_on?: string | null
          actual_unit_price?: number | null
          archived_at?: string | null
          chain_id?: string | null
          created_at?: string
          household_id: string
          id?: string
          market_price_date?: string | null
          market_price_source?: string
          market_unit_price?: number | null
          note?: string
          product_id: string
          purchase_item_id?: string | null
          source_kind: string
          store_id?: string | null
          store_label?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          acquired_on?: string | null
          actual_unit_price?: number | null
          archived_at?: string | null
          chain_id?: string | null
          created_at?: string
          household_id?: string
          id?: string
          market_price_date?: string | null
          market_price_source?: string
          market_unit_price?: number | null
          note?: string
          product_id?: string
          purchase_item_id?: string | null
          source_kind?: string
          store_id?: string | null
          store_label?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "box_lots_chain_id_household_id_fkey"
            columns: ["chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chains"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "box_lots_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "box_lots_product_id_household_id_fkey"
            columns: ["product_id", "household_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "box_lots_purchase_item_id_household_id_fkey"
            columns: ["purchase_item_id", "household_id"]
            isOneToOne: false
            referencedRelation: "purchase_items"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "box_lots_store_id_household_id_fkey"
            columns: ["store_id", "household_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "box_lots_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      box_market_links: {
        Row: {
          created_at: string
          csv_key: string
          csv_name: string
          household_id: string
          id: string
          product_id: string
        }
        Insert: {
          created_at?: string
          csv_key: string
          csv_name?: string
          household_id: string
          id?: string
          product_id: string
        }
        Update: {
          created_at?: string
          csv_key?: string
          csv_name?: string
          household_id?: string
          id?: string
          product_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "box_market_links_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "box_market_links_product_id_household_id_fkey"
            columns: ["product_id", "household_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      box_market_prices: {
        Row: {
          basis: string
          csv_updated_at: string | null
          fetched_at: string
          high_yen: number
          household_id: string
          id: string
          kind: string
          low_yen: number
          match_method: string
          median_yen: number
          outlier_count: number
          product_id: string
          sample_count: number
          shops: Json
          source: string
          source_url: string | null
        }
        Insert: {
          basis: string
          csv_updated_at?: string | null
          fetched_at?: string
          high_yen: number
          household_id: string
          id?: string
          kind: string
          low_yen: number
          match_method: string
          median_yen: number
          outlier_count?: number
          product_id: string
          sample_count: number
          shops?: Json
          source?: string
          source_url?: string | null
        }
        Update: {
          basis?: string
          csv_updated_at?: string | null
          fetched_at?: string
          high_yen?: number
          household_id?: string
          id?: string
          kind?: string
          low_yen?: number
          match_method?: string
          median_yen?: number
          outlier_count?: number
          product_id?: string
          sample_count?: number
          shops?: Json
          source?: string
          source_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "box_market_prices_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "box_market_prices_product_id_household_id_fkey"
            columns: ["product_id", "household_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      box_movements: {
        Row: {
          created_by_profile_id: string | null
          household_id: string
          id: string
          kind: string
          lot_id: string
          note: string
          occurred_at: string
          op_id: string | null
          qty: number
          ref_id: string | null
          reverts_op: string | null
          shrink_state: string
        }
        Insert: {
          created_by_profile_id?: string | null
          household_id: string
          id?: string
          kind: string
          lot_id: string
          note?: string
          occurred_at?: string
          op_id?: string | null
          qty: number
          ref_id?: string | null
          reverts_op?: string | null
          shrink_state: string
        }
        Update: {
          created_by_profile_id?: string | null
          household_id?: string
          id?: string
          kind?: string
          lot_id?: string
          note?: string
          occurred_at?: string
          op_id?: string | null
          qty?: number
          ref_id?: string | null
          reverts_op?: string | null
          shrink_state?: string
        }
        Relationships: [
          {
            foreignKeyName: "box_movements_created_by_profile_id_household_id_fkey"
            columns: ["created_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "box_movements_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "box_movements_lot_id_household_id_fkey"
            columns: ["lot_id", "household_id"]
            isOneToOne: false
            referencedRelation: "box_lots"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      box_prices: {
        Row: {
          amount_yen: number
          confirmed_on: string
          created_at: string
          household_id: string
          id: string
          product_id: string
          shrink_state: string | null
          source: string
          updated_by_profile_id: string | null
        }
        Insert: {
          amount_yen: number
          confirmed_on?: string
          created_at?: string
          household_id: string
          id?: string
          product_id: string
          shrink_state?: string | null
          source?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          amount_yen?: number
          confirmed_on?: string
          created_at?: string
          household_id?: string
          id?: string
          product_id?: string
          shrink_state?: string | null
          source?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "box_prices_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "box_prices_product_id_household_id_fkey"
            columns: ["product_id", "household_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "box_prices_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      box_receipts: {
        Row: {
          chain_id: string | null
          created_at: string
          household_id: string
          id: string
          product_id: string | null
          purchase_item_id: string
          quantity: number
          received_on: string
          shrink_state: string
          store_id: string | null
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          chain_id?: string | null
          created_at?: string
          household_id: string
          id?: string
          product_id?: string | null
          purchase_item_id: string
          quantity: number
          received_on: string
          shrink_state: string
          store_id?: string | null
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          chain_id?: string | null
          created_at?: string
          household_id?: string
          id?: string
          product_id?: string | null
          purchase_item_id?: string
          quantity?: number
          received_on?: string
          shrink_state?: string
          store_id?: string | null
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "box_receipts_chain_id_household_id_fkey"
            columns: ["chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chains"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "box_receipts_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "box_receipts_product_id_household_id_fkey"
            columns: ["product_id", "household_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "box_receipts_purchase_item_id_household_id_fkey"
            columns: ["purchase_item_id", "household_id"]
            isOneToOne: false
            referencedRelation: "purchase_items"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "box_receipts_store_id_household_id_fkey"
            columns: ["store_id", "household_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "box_receipts_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      box_settings: {
        Row: {
          created_at: string
          household_id: string
          no_shrink_pct: number
          shrink_pct: number
          sync_enabled_from: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          created_at?: string
          household_id: string
          no_shrink_pct?: number
          shrink_pct?: number
          sync_enabled_from?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          created_at?: string
          household_id?: string
          no_shrink_pct?: number
          shrink_pct?: number
          sync_enabled_from?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "box_settings_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: true
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "box_settings_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      campaigns: {
        Row: {
          chain_id: string
          created_at: string
          household_id: string
          id: string
          name: string
          store_rule: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          chain_id: string
          created_at?: string
          household_id: string
          id?: string
          name: string
          store_rule?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          chain_id?: string
          created_at?: string
          household_id?: string
          id?: string
          name?: string
          store_rule?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "campaigns_chain_id_household_id_fkey"
            columns: ["chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chains"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "campaigns_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaigns_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      card_display_orders: {
        Row: {
          card_id: string
          household_id: string
          position: number
          profile_id: string
          updated_at: string
        }
        Insert: {
          card_id: string
          household_id: string
          position: number
          profile_id: string
          updated_at?: string
        }
        Update: {
          card_id?: string
          household_id?: string
          position?: number
          profile_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "card_display_orders_card_id_household_id_fkey"
            columns: ["card_id", "household_id"]
            isOneToOne: false
            referencedRelation: "card_masters"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "card_display_orders_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_display_orders_profile_id_household_id_fkey"
            columns: ["profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      card_favorites: {
        Row: {
          card_id: string
          created_at: string
          household_id: string
          id: string
          profile_id: string
          rank: number
          updated_at: string
        }
        Insert: {
          card_id: string
          created_at?: string
          household_id: string
          id?: string
          profile_id: string
          rank?: number
          updated_at?: string
        }
        Update: {
          card_id?: string
          created_at?: string
          household_id?: string
          id?: string
          profile_id?: string
          rank?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "card_favorites_card_id_household_id_fkey"
            columns: ["card_id", "household_id"]
            isOneToOne: false
            referencedRelation: "card_masters"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "card_favorites_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_favorites_profile_id_household_id_fkey"
            columns: ["profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      card_holdings: {
        Row: {
          acquired_on: string | null
          archived_at: string | null
          card_id: string
          condition: string
          created_at: string
          household_id: string
          id: string
          note: string
          purchase_id: string | null
          quantity: number
          source: string
          unit_price_yen: number | null
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          acquired_on?: string | null
          archived_at?: string | null
          card_id: string
          condition?: string
          created_at?: string
          household_id: string
          id?: string
          note?: string
          purchase_id?: string | null
          quantity: number
          source?: string
          unit_price_yen?: number | null
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          acquired_on?: string | null
          archived_at?: string | null
          card_id?: string
          condition?: string
          created_at?: string
          household_id?: string
          id?: string
          note?: string
          purchase_id?: string | null
          quantity?: number
          source?: string
          unit_price_yen?: number | null
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "card_holdings_card_id_household_id_fkey"
            columns: ["card_id", "household_id"]
            isOneToOne: false
            referencedRelation: "card_masters"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "card_holdings_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_holdings_purchase_id_household_id_fkey"
            columns: ["purchase_id", "household_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "card_holdings_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      card_market_links: {
        Row: {
          card_id: string
          created_at: string
          household_id: string
          id: string
          match_key: string
        }
        Insert: {
          card_id: string
          created_at?: string
          household_id: string
          id?: string
          match_key: string
        }
        Update: {
          card_id?: string
          created_at?: string
          household_id?: string
          id?: string
          match_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "card_market_links_card_id_household_id_fkey"
            columns: ["card_id", "household_id"]
            isOneToOne: false
            referencedRelation: "card_masters"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "card_market_links_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      card_market_prices: {
        Row: {
          card_id: string
          condition_grade: string
          csv_updated_at: string | null
          fetched_at: string
          high_yen: number
          household_id: string
          id: string
          kind: string
          low_yen: number
          match_key: string
          median_yen: number
          outlier_count: number
          sample_count: number
          shops: Json
          source: string
          source_url: string | null
        }
        Insert: {
          card_id: string
          condition_grade?: string
          csv_updated_at?: string | null
          fetched_at?: string
          high_yen: number
          household_id: string
          id?: string
          kind: string
          low_yen: number
          match_key?: string
          median_yen: number
          outlier_count?: number
          sample_count: number
          shops?: Json
          source?: string
          source_url?: string | null
        }
        Update: {
          card_id?: string
          condition_grade?: string
          csv_updated_at?: string | null
          fetched_at?: string
          high_yen?: number
          household_id?: string
          id?: string
          kind?: string
          low_yen?: number
          match_key?: string
          median_yen?: number
          outlier_count?: number
          sample_count?: number
          shops?: Json
          source?: string
          source_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "card_market_prices_card_id_household_id_fkey"
            columns: ["card_id", "household_id"]
            isOneToOne: false
            referencedRelation: "card_masters"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "card_market_prices_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      card_masters: {
        Row: {
          analysis_run_id: string | null
          archived_at: string | null
          card_number: string
          card_type: string
          created_at: string
          household_id: string
          id: string
          image_path: string | null
          image_sha256: string | null
          name: string
          product_id: string | null
          product_name: string
          rarity: string
          set_code: string
          source_url: string | null
          thumb_path: string | null
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          analysis_run_id?: string | null
          archived_at?: string | null
          card_number?: string
          card_type?: string
          created_at?: string
          household_id: string
          id?: string
          image_path?: string | null
          image_sha256?: string | null
          name: string
          product_id?: string | null
          product_name?: string
          rarity?: string
          set_code?: string
          source_url?: string | null
          thumb_path?: string | null
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          analysis_run_id?: string | null
          archived_at?: string | null
          card_number?: string
          card_type?: string
          created_at?: string
          household_id?: string
          id?: string
          image_path?: string | null
          image_sha256?: string | null
          name?: string
          product_id?: string | null
          product_name?: string
          rarity?: string
          set_code?: string
          source_url?: string | null
          thumb_path?: string | null
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "card_masters_analysis_run_id_household_id_fkey"
            columns: ["analysis_run_id", "household_id"]
            isOneToOne: false
            referencedRelation: "ai_extraction_logs"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "card_masters_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_masters_product_id_household_id_fkey"
            columns: ["product_id", "household_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "card_masters_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      card_prices: {
        Row: {
          amount_yen: number
          card_id: string
          confirmed_on: string
          created_at: string
          household_id: string
          id: string
          kind: string
          source: string
          source_url: string | null
          updated_by_profile_id: string | null
        }
        Insert: {
          amount_yen: number
          card_id: string
          confirmed_on?: string
          created_at?: string
          household_id: string
          id?: string
          kind: string
          source?: string
          source_url?: string | null
          updated_by_profile_id?: string | null
        }
        Update: {
          amount_yen?: number
          card_id?: string
          confirmed_on?: string
          created_at?: string
          household_id?: string
          id?: string
          kind?: string
          source?: string
          source_url?: string | null
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "card_prices_card_id_household_id_fkey"
            columns: ["card_id", "household_id"]
            isOneToOne: false
            referencedRelation: "card_masters"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "card_prices_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_prices_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      chain_aliases: {
        Row: {
          alias: string
          chain_id: string
          created_at: string
          household_id: string
          id: string
          normalized_alias: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          alias: string
          chain_id: string
          created_at?: string
          household_id: string
          id?: string
          normalized_alias: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          alias?: string
          chain_id?: string
          created_at?: string
          household_id?: string
          id?: string
          normalized_alias?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "chain_aliases_chain_id_household_id_fkey"
            columns: ["chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chains"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "chain_aliases_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chain_aliases_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      chain_condition_states: {
        Row: {
          condition_id: string
          confirmed_on: string | null
          created_at: string
          household_id: string
          id: string
          note: string
          profile_id: string
          state: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          condition_id: string
          confirmed_on?: string | null
          created_at?: string
          household_id: string
          id?: string
          note?: string
          profile_id: string
          state?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          condition_id?: string
          confirmed_on?: string | null
          created_at?: string
          household_id?: string
          id?: string
          note?: string
          profile_id?: string
          state?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "chain_condition_states_condition_id_household_id_fkey"
            columns: ["condition_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chain_conditions"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "chain_condition_states_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chain_condition_states_profile_id_household_id_fkey"
            columns: ["profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "chain_condition_states_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      chain_conditions: {
        Row: {
          archived_at: string | null
          chain_id: string
          created_at: string
          household_id: string
          id: string
          join_prev: string
          kind: string
          label: string
          note: string
          params: Json
          sort_order: number
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          archived_at?: string | null
          chain_id: string
          created_at?: string
          household_id: string
          id?: string
          join_prev?: string
          kind: string
          label?: string
          note?: string
          params?: Json
          sort_order?: number
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          archived_at?: string | null
          chain_id?: string
          created_at?: string
          household_id?: string
          id?: string
          join_prev?: string
          kind?: string
          label?: string
          note?: string
          params?: Json
          sort_order?: number
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "chain_conditions_chain_id_household_id_fkey"
            columns: ["chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chains"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "chain_conditions_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chain_conditions_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      chain_merge_history: {
        Row: {
          counts: Json
          from_chain_id: string
          from_name: string
          household_id: string
          id: string
          into_chain_id: string
          into_name: string
          merged_at: string
          merged_by_profile_id: string | null
        }
        Insert: {
          counts?: Json
          from_chain_id: string
          from_name?: string
          household_id: string
          id?: string
          into_chain_id: string
          into_name?: string
          merged_at?: string
          merged_by_profile_id?: string | null
        }
        Update: {
          counts?: Json
          from_chain_id?: string
          from_name?: string
          household_id?: string
          id?: string
          into_chain_id?: string
          into_name?: string
          merged_at?: string
          merged_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "chain_merge_history_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      chain_requirements: {
        Row: {
          archived_at: string | null
          chain_id: string
          created_at: string
          description: string
          household_id: string
          id: string
          kind: string
          label: string
          min_purchase_amount_yen: number | null
          min_purchase_count: number | null
          updated_at: string
          updated_by_profile_id: string | null
          valid_months: number | null
        }
        Insert: {
          archived_at?: string | null
          chain_id: string
          created_at?: string
          description?: string
          household_id: string
          id?: string
          kind: string
          label: string
          min_purchase_amount_yen?: number | null
          min_purchase_count?: number | null
          updated_at?: string
          updated_by_profile_id?: string | null
          valid_months?: number | null
        }
        Update: {
          archived_at?: string | null
          chain_id?: string
          created_at?: string
          description?: string
          household_id?: string
          id?: string
          kind?: string
          label?: string
          min_purchase_amount_yen?: number | null
          min_purchase_count?: number | null
          updated_at?: string
          updated_by_profile_id?: string | null
          valid_months?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "chain_requirements_chain_id_household_id_fkey"
            columns: ["chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chains"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "chain_requirements_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chain_requirements_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      chains: {
        Row: {
          archived_at: string | null
          box_shrink_hint: string | null
          brand_group: string | null
          created_at: string
          default_application_rule: string
          household_id: string
          id: string
          is_provisional: boolean
          logo_path: string | null
          logo_sha256: string | null
          memo: string
          name: string
          operation_kind: string | null
          store_select_default: boolean
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          archived_at?: string | null
          box_shrink_hint?: string | null
          brand_group?: string | null
          created_at?: string
          default_application_rule?: string
          household_id: string
          id?: string
          is_provisional?: boolean
          logo_path?: string | null
          logo_sha256?: string | null
          memo?: string
          name: string
          operation_kind?: string | null
          store_select_default?: boolean
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          archived_at?: string | null
          box_shrink_hint?: string | null
          brand_group?: string | null
          created_at?: string
          default_application_rule?: string
          household_id?: string
          id?: string
          is_provisional?: boolean
          logo_path?: string | null
          logo_sha256?: string | null
          memo?: string
          name?: string
          operation_kind?: string | null
          store_select_default?: boolean
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "chains_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chains_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      collection_candidates: {
        Row: {
          ai_calls: number
          analyzed_version: string | null
          attempts: number
          change_count: number
          completed_at: string | null
          content_hash: string | null
          cost_jpy: number
          created_at: string
          dedupe_key: string
          discovered_run_id: string | null
          draft: Json | null
          due_at: string | null
          fail_kind: string | null
          fetch_methods: string[]
          fetched_at: string
          hold_count: number
          household_id: string
          id: string
          job_state: string
          kind: string
          last_changed_at: string | null
          last_checked_at: string | null
          last_error: string | null
          last_good: Json | null
          lease_until: string | null
          list_hash: string | null
          locked_by: string | null
          lottery_id: string | null
          manual_reason: string
          manual_resolved_at: string | null
          manual_resolved_by: string | null
          manual_since: string | null
          manual_state: string | null
          memo_id: string | null
          next_run_at: string | null
          origin_host: string | null
          page_hash: string | null
          reasons: string[]
          resolved_at: string | null
          service_host: string | null
          source_id: string | null
          source_url: string | null
          started_at: string | null
          status: string
          title: string
          triage: string | null
          triage_reason: string
          x_post_id: string | null
        }
        Insert: {
          ai_calls?: number
          analyzed_version?: string | null
          attempts?: number
          change_count?: number
          completed_at?: string | null
          content_hash?: string | null
          cost_jpy?: number
          created_at?: string
          dedupe_key: string
          discovered_run_id?: string | null
          draft?: Json | null
          due_at?: string | null
          fail_kind?: string | null
          fetch_methods?: string[]
          fetched_at?: string
          hold_count?: number
          household_id: string
          id?: string
          job_state?: string
          kind?: string
          last_changed_at?: string | null
          last_checked_at?: string | null
          last_error?: string | null
          last_good?: Json | null
          lease_until?: string | null
          list_hash?: string | null
          locked_by?: string | null
          lottery_id?: string | null
          manual_reason?: string
          manual_resolved_at?: string | null
          manual_resolved_by?: string | null
          manual_since?: string | null
          manual_state?: string | null
          memo_id?: string | null
          next_run_at?: string | null
          origin_host?: string | null
          page_hash?: string | null
          reasons?: string[]
          resolved_at?: string | null
          service_host?: string | null
          source_id?: string | null
          source_url?: string | null
          started_at?: string | null
          status: string
          title?: string
          triage?: string | null
          triage_reason?: string
          x_post_id?: string | null
        }
        Update: {
          ai_calls?: number
          analyzed_version?: string | null
          attempts?: number
          change_count?: number
          completed_at?: string | null
          content_hash?: string | null
          cost_jpy?: number
          created_at?: string
          dedupe_key?: string
          discovered_run_id?: string | null
          draft?: Json | null
          due_at?: string | null
          fail_kind?: string | null
          fetch_methods?: string[]
          fetched_at?: string
          hold_count?: number
          household_id?: string
          id?: string
          job_state?: string
          kind?: string
          last_changed_at?: string | null
          last_checked_at?: string | null
          last_error?: string | null
          last_good?: Json | null
          lease_until?: string | null
          list_hash?: string | null
          locked_by?: string | null
          lottery_id?: string | null
          manual_reason?: string
          manual_resolved_at?: string | null
          manual_resolved_by?: string | null
          manual_since?: string | null
          manual_state?: string | null
          memo_id?: string | null
          next_run_at?: string | null
          origin_host?: string | null
          page_hash?: string | null
          reasons?: string[]
          resolved_at?: string | null
          service_host?: string | null
          source_id?: string | null
          source_url?: string | null
          started_at?: string | null
          status?: string
          title?: string
          triage?: string | null
          triage_reason?: string
          x_post_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "collection_candidates_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "collection_candidates_lottery_id_household_id_fkey"
            columns: ["lottery_id", "household_id"]
            isOneToOne: false
            referencedRelation: "lotteries"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "collection_candidates_source_id_household_id_fkey"
            columns: ["source_id", "household_id"]
            isOneToOne: false
            referencedRelation: "collection_sources"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      collection_daily_stats: {
        Row: {
          ai_calls: number
          ai_failed: number
          ai_log_failures: number
          ai_success: number
          changed: number
          cost_jpy: number
          day: string
          discovered_initial: number
          discovered_new: number
          duplicates: number
          excluded: number
          excluded_region: number
          failed_jobs: number
          household_id: string
          input_tokens: number
          output_tokens: number
          provisional_registered: number
          queue_remaining: number | null
          registered_caution: number
          registered_new: number
          review_added: number
          review_reasons: Json
          updated_at: string
          updated_existing: number
          x_posts_manual: number
        }
        Insert: {
          ai_calls?: number
          ai_failed?: number
          ai_log_failures?: number
          ai_success?: number
          changed?: number
          cost_jpy?: number
          day: string
          discovered_initial?: number
          discovered_new?: number
          duplicates?: number
          excluded?: number
          excluded_region?: number
          failed_jobs?: number
          household_id: string
          input_tokens?: number
          output_tokens?: number
          provisional_registered?: number
          queue_remaining?: number | null
          registered_caution?: number
          registered_new?: number
          review_added?: number
          review_reasons?: Json
          updated_at?: string
          updated_existing?: number
          x_posts_manual?: number
        }
        Update: {
          ai_calls?: number
          ai_failed?: number
          ai_log_failures?: number
          ai_success?: number
          changed?: number
          cost_jpy?: number
          day?: string
          discovered_initial?: number
          discovered_new?: number
          duplicates?: number
          excluded?: number
          excluded_region?: number
          failed_jobs?: number
          household_id?: string
          input_tokens?: number
          output_tokens?: number
          provisional_registered?: number
          queue_remaining?: number | null
          registered_caution?: number
          registered_new?: number
          review_added?: number
          review_reasons?: Json
          updated_at?: string
          updated_existing?: number
          x_posts_manual?: number
        }
        Relationships: [
          {
            foreignKeyName: "collection_daily_stats_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      collection_exclusion_log: {
        Row: {
          candidate_id: string
          created_at: string
          created_by_profile_id: string | null
          detail: Json
          duplicate_candidate_id: string | null
          duplicate_lottery_id: string | null
          household_id: string
          id: string
          reason_code: string
          rule_id: string | null
          rule_table: string | null
        }
        Insert: {
          candidate_id: string
          created_at?: string
          created_by_profile_id?: string | null
          detail?: Json
          duplicate_candidate_id?: string | null
          duplicate_lottery_id?: string | null
          household_id: string
          id?: string
          reason_code: string
          rule_id?: string | null
          rule_table?: string | null
        }
        Update: {
          candidate_id?: string
          created_at?: string
          created_by_profile_id?: string | null
          detail?: Json
          duplicate_candidate_id?: string | null
          duplicate_lottery_id?: string | null
          household_id?: string
          id?: string
          reason_code?: string
          rule_id?: string | null
          rule_table?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "collection_exclusion_log_candidate_id_household_id_fkey"
            columns: ["candidate_id", "household_id"]
            isOneToOne: false
            referencedRelation: "collection_candidates"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "collection_exclusion_log_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      collection_exclusions: {
        Row: {
          active: boolean
          chain_id: string | null
          created_at: string
          created_by_profile_id: string | null
          household_id: string
          id: string
          key: string
          label: string
          reason_code: string
          reason_note: string
          released_at: string | null
          released_by_profile_id: string | null
          scope: string
          store_id: string | null
          updated_at: string
        }
        Insert: {
          active?: boolean
          chain_id?: string | null
          created_at?: string
          created_by_profile_id?: string | null
          household_id: string
          id?: string
          key: string
          label?: string
          reason_code: string
          reason_note?: string
          released_at?: string | null
          released_by_profile_id?: string | null
          scope: string
          store_id?: string | null
          updated_at?: string
        }
        Update: {
          active?: boolean
          chain_id?: string | null
          created_at?: string
          created_by_profile_id?: string | null
          household_id?: string
          id?: string
          key?: string
          label?: string
          reason_code?: string
          reason_note?: string
          released_at?: string | null
          released_by_profile_id?: string | null
          scope?: string
          store_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "collection_exclusions_chain_id_household_id_fkey"
            columns: ["chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chains"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "collection_exclusions_created_by_profile_id_household_id_fkey"
            columns: ["created_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "collection_exclusions_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "collection_exclusions_store_id_household_id_fkey"
            columns: ["store_id", "household_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      collection_hard_sources: {
        Row: {
          alt_fail: number
          alt_source: string | null
          alt_success: number
          chain_id: string | null
          created_at: string
          fail_count: number
          fail_kind: string | null
          household_id: string
          id: string
          key: string
          label: string
          last_checked_at: string | null
          last_failed_at: string | null
          needs_manual: boolean
          origin_url: string | null
          scope: string
          service_host: string | null
          store_id: string | null
          updated_at: string
        }
        Insert: {
          alt_fail?: number
          alt_source?: string | null
          alt_success?: number
          chain_id?: string | null
          created_at?: string
          fail_count?: number
          fail_kind?: string | null
          household_id: string
          id?: string
          key: string
          label?: string
          last_checked_at?: string | null
          last_failed_at?: string | null
          needs_manual?: boolean
          origin_url?: string | null
          scope: string
          service_host?: string | null
          store_id?: string | null
          updated_at?: string
        }
        Update: {
          alt_fail?: number
          alt_source?: string | null
          alt_success?: number
          chain_id?: string | null
          created_at?: string
          fail_count?: number
          fail_kind?: string | null
          household_id?: string
          id?: string
          key?: string
          label?: string
          last_checked_at?: string | null
          last_failed_at?: string | null
          needs_manual?: boolean
          origin_url?: string | null
          scope?: string
          service_host?: string | null
          store_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "collection_hard_sources_chain_id_household_id_fkey"
            columns: ["chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chains"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "collection_hard_sources_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "collection_hard_sources_store_id_household_id_fkey"
            columns: ["store_id", "household_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      collection_memos: {
        Row: {
          announced_start: string | null
          chain_id: string | null
          chain_name: string
          check_count: number
          created_at: string
          created_by_profile_id: string | null
          fetch_state: string
          found_candidate_id: string | null
          household_id: string
          id: string
          last_checked_at: string | null
          last_content_hash: string | null
          lottery_id: string | null
          note: string
          priority: string
          product_ids: string[]
          product_names: string[]
          reference_url: string | null
          state: string
          state_detail: string
          store_id: string | null
          store_name: string
          updated_at: string
        }
        Insert: {
          announced_start?: string | null
          chain_id?: string | null
          chain_name?: string
          check_count?: number
          created_at?: string
          created_by_profile_id?: string | null
          fetch_state?: string
          found_candidate_id?: string | null
          household_id: string
          id?: string
          last_checked_at?: string | null
          last_content_hash?: string | null
          lottery_id?: string | null
          note?: string
          priority?: string
          product_ids?: string[]
          product_names?: string[]
          reference_url?: string | null
          state?: string
          state_detail?: string
          store_id?: string | null
          store_name?: string
          updated_at?: string
        }
        Update: {
          announced_start?: string | null
          chain_id?: string | null
          chain_name?: string
          check_count?: number
          created_at?: string
          created_by_profile_id?: string | null
          fetch_state?: string
          found_candidate_id?: string | null
          household_id?: string
          id?: string
          last_checked_at?: string | null
          last_content_hash?: string | null
          lottery_id?: string | null
          note?: string
          priority?: string
          product_ids?: string[]
          product_names?: string[]
          reference_url?: string | null
          state?: string
          state_detail?: string
          store_id?: string | null
          store_name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "collection_memos_chain_id_household_id_fkey"
            columns: ["chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chains"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "collection_memos_created_by_profile_id_household_id_fkey"
            columns: ["created_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "collection_memos_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "collection_memos_lottery_id_household_id_fkey"
            columns: ["lottery_id", "household_id"]
            isOneToOne: false
            referencedRelation: "lotteries"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "collection_memos_store_id_household_id_fkey"
            columns: ["store_id", "household_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      collection_rules: {
        Row: {
          active: boolean
          chain_id: string | null
          chain_name: string
          city: string
          created_at: string
          created_by_profile_id: string | null
          household_id: string
          id: string
          keywords: string[]
          kind: string
          label: string
          note: string
          prefecture: string
          released_at: string | null
          source_candidate_id: string | null
          store_id: string | null
          store_name: string
          updated_at: string
        }
        Insert: {
          active?: boolean
          chain_id?: string | null
          chain_name?: string
          city?: string
          created_at?: string
          created_by_profile_id?: string | null
          household_id: string
          id?: string
          keywords?: string[]
          kind: string
          label?: string
          note?: string
          prefecture?: string
          released_at?: string | null
          source_candidate_id?: string | null
          store_id?: string | null
          store_name?: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          chain_id?: string | null
          chain_name?: string
          city?: string
          created_at?: string
          created_by_profile_id?: string | null
          household_id?: string
          id?: string
          keywords?: string[]
          kind?: string
          label?: string
          note?: string
          prefecture?: string
          released_at?: string | null
          source_candidate_id?: string | null
          store_id?: string | null
          store_name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "collection_rules_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      collection_run_acks: {
        Row: {
          acked_at: string
          household_id: string
          run_id: string
          user_id: string
        }
        Insert: {
          acked_at?: string
          household_id: string
          run_id: string
          user_id: string
        }
        Update: {
          acked_at?: string
          household_id?: string
          run_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "collection_run_acks_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "collection_run_acks_run_id_household_id_fkey"
            columns: ["run_id", "household_id"]
            isOneToOne: false
            referencedRelation: "collection_runs"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      collection_runs: {
        Row: {
          ai_calls: number
          changed_count: number
          error_count: number
          finished_at: string | null
          household_id: string
          id: string
          items_found: number
          new_count: number
          phase: string
          processed_count: number
          registered_count: number
          result: string | null
          skipped_count: number
          slot_date: string | null
          sources_failed: number
          sources_ok: number
          sources_total: number
          started_at: string
          status: string
          stop_reason: string | null
          summary: Json
          trigger: string
          web_fetched: number
          x_calls: number
          x_posts: number
        }
        Insert: {
          ai_calls?: number
          changed_count?: number
          error_count?: number
          finished_at?: string | null
          household_id: string
          id?: string
          items_found?: number
          new_count?: number
          phase?: string
          processed_count?: number
          registered_count?: number
          result?: string | null
          skipped_count?: number
          slot_date?: string | null
          sources_failed?: number
          sources_ok?: number
          sources_total?: number
          started_at?: string
          status?: string
          stop_reason?: string | null
          summary?: Json
          trigger: string
          web_fetched?: number
          x_calls?: number
          x_posts?: number
        }
        Update: {
          ai_calls?: number
          changed_count?: number
          error_count?: number
          finished_at?: string | null
          household_id?: string
          id?: string
          items_found?: number
          new_count?: number
          phase?: string
          processed_count?: number
          registered_count?: number
          result?: string | null
          skipped_count?: number
          slot_date?: string | null
          sources_failed?: number
          sources_ok?: number
          sources_total?: number
          started_at?: string
          status?: string
          stop_reason?: string | null
          summary?: Json
          trigger?: string
          web_fetched?: number
          x_calls?: number
          x_posts?: number
        }
        Relationships: [
          {
            foreignKeyName: "collection_runs_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      collection_settings: {
        Row: {
          apply_methods: string[]
          auto_register: boolean
          consecutive_failures: number
          household_id: string
          id: string
          include_online: boolean
          max_ai_per_run: number
          max_distance_km: number | null
          paused_reason: string | null
          paused_until: string | null
          prefectures: string[]
          product_ids: string[]
          product_mode: string
          receive_methods: string[]
          recheck_hours: number
          req_exclude: string[]
          req_include: string[]
          result_notice_profile_id: string | null
          schedule_enabled: boolean
          schedule_hour_jst: number
          schedule_hour2_jst: number | null
          set_name: string
          status_mode: string
          track_upcoming: boolean
          updated_at: string
          worker_batch: number
          worker_daily_ai_limit: number
          worker_enabled: boolean
          worker_limit_override: number | null
          worker_limit_override_date: string | null
          x_enabled: boolean
          x_max_posts_per_run: number
          x_monthly_budget_jpy: number
        }
        Insert: {
          apply_methods?: string[]
          auto_register?: boolean
          consecutive_failures?: number
          household_id: string
          id?: string
          include_online?: boolean
          max_ai_per_run?: number
          max_distance_km?: number | null
          paused_reason?: string | null
          paused_until?: string | null
          prefectures?: string[]
          product_ids?: string[]
          product_mode?: string
          receive_methods?: string[]
          recheck_hours?: number
          req_exclude?: string[]
          req_include?: string[]
          result_notice_profile_id?: string | null
          schedule_enabled?: boolean
          schedule_hour_jst?: number
          schedule_hour2_jst?: number | null
          set_name?: string
          status_mode?: string
          track_upcoming?: boolean
          updated_at?: string
          worker_batch?: number
          worker_daily_ai_limit?: number
          worker_enabled?: boolean
          worker_limit_override?: number | null
          worker_limit_override_date?: string | null
          x_enabled?: boolean
          x_max_posts_per_run?: number
          x_monthly_budget_jpy?: number
        }
        Update: {
          apply_methods?: string[]
          auto_register?: boolean
          consecutive_failures?: number
          household_id?: string
          id?: string
          include_online?: boolean
          max_ai_per_run?: number
          max_distance_km?: number | null
          paused_reason?: string | null
          paused_until?: string | null
          prefectures?: string[]
          product_ids?: string[]
          product_mode?: string
          receive_methods?: string[]
          recheck_hours?: number
          req_exclude?: string[]
          req_include?: string[]
          result_notice_profile_id?: string | null
          schedule_enabled?: boolean
          schedule_hour_jst?: number
          schedule_hour2_jst?: number | null
          set_name?: string
          status_mode?: string
          track_upcoming?: boolean
          updated_at?: string
          worker_batch?: number
          worker_daily_ai_limit?: number
          worker_enabled?: boolean
          worker_limit_override?: number | null
          worker_limit_override_date?: string | null
          x_enabled?: boolean
          x_max_posts_per_run?: number
          x_monthly_budget_jpy?: number
        }
        Relationships: [
          {
            foreignKeyName: "collection_settings_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "collection_settings_notice_profile_fk"
            columns: ["result_notice_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      collection_source_attempts: {
        Row: {
          created_at: string
          detail: Json | null
          household_id: string
          id: string
          items: number
          message: string
          new_count: number
          run_id: string | null
          slot_date: string | null
          source_id: string
          status: string
          trigger: string
        }
        Insert: {
          created_at?: string
          detail?: Json | null
          household_id: string
          id?: string
          items?: number
          message?: string
          new_count?: number
          run_id?: string | null
          slot_date?: string | null
          source_id: string
          status: string
          trigger: string
        }
        Update: {
          created_at?: string
          detail?: Json | null
          household_id?: string
          id?: string
          items?: number
          message?: string
          new_count?: number
          run_id?: string | null
          slot_date?: string | null
          source_id?: string
          status?: string
          trigger?: string
        }
        Relationships: [
          {
            foreignKeyName: "collection_source_attempts_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      collection_sources: {
        Row: {
          adapter: string
          consecutive_failures: number
          created_at: string
          enabled: boolean
          error_message: string | null
          household_id: string
          id: string
          interval_hours: number
          kind: string
          last_attempt_at: string | null
          last_changed_at: string | null
          last_item_count: number
          last_new_count: number
          last_result: string | null
          last_success_at: string | null
          name: string
          status: string
          updated_at: string
          url: string | null
          x_since_id: string | null
          x_user_id: string | null
          x_username: string | null
        }
        Insert: {
          adapter?: string
          consecutive_failures?: number
          created_at?: string
          enabled?: boolean
          error_message?: string | null
          household_id: string
          id?: string
          interval_hours?: number
          kind: string
          last_attempt_at?: string | null
          last_changed_at?: string | null
          last_item_count?: number
          last_new_count?: number
          last_result?: string | null
          last_success_at?: string | null
          name: string
          status?: string
          updated_at?: string
          url?: string | null
          x_since_id?: string | null
          x_user_id?: string | null
          x_username?: string | null
        }
        Update: {
          adapter?: string
          consecutive_failures?: number
          created_at?: string
          enabled?: boolean
          error_message?: string | null
          household_id?: string
          id?: string
          interval_hours?: number
          kind?: string
          last_attempt_at?: string | null
          last_changed_at?: string | null
          last_item_count?: number
          last_new_count?: number
          last_result?: string | null
          last_success_at?: string | null
          name?: string
          status?: string
          updated_at?: string
          url?: string | null
          x_since_id?: string | null
          x_user_id?: string | null
          x_username?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "collection_sources_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      condition_multipliers: {
        Row: {
          a_pct: number
          b_pct: number
          c_pct: number
          household_id: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          a_pct?: number
          b_pct?: number
          c_pct?: number
          household_id: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          a_pct?: number
          b_pct?: number
          c_pct?: number
          household_id?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "condition_multipliers_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: true
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      eligibility_purchases: {
        Row: {
          amount_yen: number | null
          archived_at: string | null
          counts_until: string | null
          created_at: string
          household_id: string
          id: string
          note: string
          purchased_on: string | null
          quantity: number | null
          service_account_id: string
          store_id: string | null
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          amount_yen?: number | null
          archived_at?: string | null
          counts_until?: string | null
          created_at?: string
          household_id: string
          id?: string
          note?: string
          purchased_on?: string | null
          quantity?: number | null
          service_account_id: string
          store_id?: string | null
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          amount_yen?: number | null
          archived_at?: string | null
          counts_until?: string | null
          created_at?: string
          household_id?: string
          id?: string
          note?: string
          purchased_on?: string | null
          quantity?: number | null
          service_account_id?: string
          store_id?: string | null
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "eligibility_purchases_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "eligibility_purchases_service_account_id_household_id_fkey"
            columns: ["service_account_id", "household_id"]
            isOneToOne: false
            referencedRelation: "service_accounts"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "eligibility_purchases_store_id_household_id_fkey"
            columns: ["store_id", "household_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "eligibility_purchases_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      family_groups: {
        Row: {
          archived_at: string | null
          created_at: string
          household_id: string
          id: string
          label: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          archived_at?: string | null
          created_at?: string
          household_id: string
          id?: string
          label: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          household_id?: string
          id?: string
          label?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "family_groups_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "family_groups_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      fuel_settings: {
        Row: {
          household_id: string
          km_per_l: number
          price_per_l: number
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          household_id: string
          km_per_l?: number
          price_per_l?: number
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          household_id?: string
          km_per_l?: number
          price_per_l?: number
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "fuel_settings_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: true
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      household_members: {
        Row: {
          created_at: string
          household_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          household_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          household_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "household_members_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      household_settings: {
        Row: {
          ai_monthly_budget_jpy: number
          ai_usd_jpy_rate: number
          auto_ai_enabled: boolean
          card_display: Json
          distance_bands_km: Json
          home_address: string | null
          home_lat: number | null
          home_lng: number | null
          household_id: string
          travel_review_needed: boolean
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          ai_monthly_budget_jpy?: number
          ai_usd_jpy_rate?: number
          auto_ai_enabled?: boolean
          card_display?: Json
          distance_bands_km?: Json
          home_address?: string | null
          home_lat?: number | null
          home_lng?: number | null
          household_id: string
          travel_review_needed?: boolean
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          ai_monthly_budget_jpy?: number
          ai_usd_jpy_rate?: number
          auto_ai_enabled?: boolean
          card_display?: Json
          distance_bands_km?: Json
          home_address?: string | null
          home_lat?: number | null
          home_lng?: number | null
          household_id?: string
          travel_review_needed?: boolean
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "household_settings_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: true
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "household_settings_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      households: {
        Row: {
          created_at: string
          id: string
          name: string
          owner_auth_user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          name?: string
          owner_auth_user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          owner_auth_user_id?: string
        }
        Relationships: []
      }
      identities: {
        Row: {
          address_group_id: string
          archived_at: string | null
          created_at: string
          display_label: string
          family_group_id: string
          household_id: string
          id: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          address_group_id: string
          archived_at?: string | null
          created_at?: string
          display_label: string
          family_group_id: string
          household_id: string
          id?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          address_group_id?: string
          archived_at?: string | null
          created_at?: string
          display_label?: string
          family_group_id?: string
          household_id?: string
          id?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "identities_address_group_id_household_id_fkey"
            columns: ["address_group_id", "household_id"]
            isOneToOne: false
            referencedRelation: "address_groups"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "identities_family_group_id_household_id_fkey"
            columns: ["family_group_id", "household_id"]
            isOneToOne: false
            referencedRelation: "family_groups"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "identities_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "identities_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      item_default_images: {
        Row: {
          category: string
          household_id: string
          sha256: string
          storage_path: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          category: string
          household_id: string
          sha256: string
          storage_path: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          category?: string
          household_id?: string
          sha256?: string
          storage_path?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "item_default_images_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      limit_exemptions: {
        Row: {
          created_at: string
          household_id: string
          id: string
          lottery_id: string
          reason: string
          service_account_id: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          created_at?: string
          household_id: string
          id?: string
          lottery_id: string
          reason?: string
          service_account_id: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          created_at?: string
          household_id?: string
          id?: string
          lottery_id?: string
          reason?: string
          service_account_id?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "limit_exemptions_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "limit_exemptions_lottery_id_household_id_fkey"
            columns: ["lottery_id", "household_id"]
            isOneToOne: false
            referencedRelation: "lotteries"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "limit_exemptions_service_account_id_household_id_fkey"
            columns: ["service_account_id", "household_id"]
            isOneToOne: false
            referencedRelation: "service_accounts"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "limit_exemptions_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      lotteries: {
        Row: {
          announcement_inferred: boolean
          announcement_method: string
          announcement_methods: string[]
          announcement_target: string
          announcement_url: string | null
          apply_deadline_at: string | null
          apply_deadline_date: string | null
          apply_deadline_precision: string
          apply_method: string
          apply_start_at: string | null
          apply_start_date: string | null
          apply_start_precision: string
          archived_at: string | null
          box_shrink_hint: string | null
          campaign_id: string | null
          cautions: Json
          cautions_updated_at: string | null
          chain_id: string
          conditions_text: string
          confidence: string | null
          confirmed_at: string | null
          confirmed_by_profile_id: string | null
          created_at: string
          event_state: string
          exclusion_reason_code: string | null
          exclusion_reason_note: string
          household_id: string
          id: string
          import_key: string | null
          is_new: boolean
          limit_basis: string
          limit_max_count: number
          lottery_kind: string
          memo: string
          multi_mode: string
          procedure_deadline_at: string | null
          procedure_deadline_date: string | null
          procedure_deadline_precision: string
          procedure_split: boolean
          procedure_start_at: string | null
          procedure_start_date: string | null
          procedure_start_precision: string
          receive_deadline_at: string | null
          receive_deadline_date: string | null
          receive_deadline_precision: string
          receive_method: string
          receive_start_at: string | null
          receive_start_date: string | null
          receive_start_precision: string
          registration_path: string | null
          auto_dedupe_key: string | null
          merged_sources: Json
          requirement_details: Json
          requirement_logic: string
          requirement_tags: string[]
          result_at: string | null
          result_date: string | null
          result_end_date: string | null
          result_precision: string
          selectable_stores: Json | null
          source_kind: string
          source_urls: string[]
          store_id: string | null
          store_mode: string
          unconfirmed_fields: string[]
          updated_at: string
          updated_by_profile_id: string | null
          valid_until_date: string | null
          verification_text: string
        }
        Insert: {
          announcement_inferred?: boolean
          announcement_method?: string
          announcement_methods?: string[]
          announcement_target?: string
          announcement_url?: string | null
          apply_deadline_at?: string | null
          apply_deadline_date?: string | null
          apply_deadline_precision?: string
          apply_method?: string
          apply_start_at?: string | null
          apply_start_date?: string | null
          apply_start_precision?: string
          archived_at?: string | null
          box_shrink_hint?: string | null
          campaign_id?: string | null
          cautions?: Json
          cautions_updated_at?: string | null
          chain_id: string
          conditions_text?: string
          confidence?: string | null
          confirmed_at?: string | null
          confirmed_by_profile_id?: string | null
          created_at?: string
          event_state?: string
          exclusion_reason_code?: string | null
          exclusion_reason_note?: string
          household_id: string
          id?: string
          import_key?: string | null
          is_new?: boolean
          limit_basis?: string
          limit_max_count?: number
          lottery_kind?: string
          memo?: string
          multi_mode?: string
          procedure_deadline_at?: string | null
          procedure_deadline_date?: string | null
          procedure_deadline_precision?: string
          procedure_split?: boolean
          procedure_start_at?: string | null
          procedure_start_date?: string | null
          procedure_start_precision?: string
          receive_deadline_at?: string | null
          receive_deadline_date?: string | null
          receive_deadline_precision?: string
          receive_method?: string
          receive_start_at?: string | null
          receive_start_date?: string | null
          receive_start_precision?: string
          registration_path?: string | null
          auto_dedupe_key?: string | null
          merged_sources?: Json
          requirement_details?: Json
          requirement_logic?: string
          requirement_tags?: string[]
          result_at?: string | null
          result_date?: string | null
          result_end_date?: string | null
          result_precision?: string
          selectable_stores?: Json | null
          source_kind?: string
          source_urls?: string[]
          store_id?: string | null
          store_mode?: string
          unconfirmed_fields?: string[]
          updated_at?: string
          updated_by_profile_id?: string | null
          valid_until_date?: string | null
          verification_text?: string
        }
        Update: {
          announcement_inferred?: boolean
          announcement_method?: string
          announcement_methods?: string[]
          announcement_target?: string
          announcement_url?: string | null
          apply_deadline_at?: string | null
          apply_deadline_date?: string | null
          apply_deadline_precision?: string
          apply_method?: string
          apply_start_at?: string | null
          apply_start_date?: string | null
          apply_start_precision?: string
          archived_at?: string | null
          box_shrink_hint?: string | null
          campaign_id?: string | null
          cautions?: Json
          cautions_updated_at?: string | null
          chain_id?: string
          conditions_text?: string
          confidence?: string | null
          confirmed_at?: string | null
          confirmed_by_profile_id?: string | null
          created_at?: string
          event_state?: string
          exclusion_reason_code?: string | null
          exclusion_reason_note?: string
          household_id?: string
          id?: string
          import_key?: string | null
          is_new?: boolean
          limit_basis?: string
          limit_max_count?: number
          lottery_kind?: string
          memo?: string
          multi_mode?: string
          procedure_deadline_at?: string | null
          procedure_deadline_date?: string | null
          procedure_deadline_precision?: string
          procedure_split?: boolean
          procedure_start_at?: string | null
          procedure_start_date?: string | null
          procedure_start_precision?: string
          receive_deadline_at?: string | null
          receive_deadline_date?: string | null
          receive_deadline_precision?: string
          receive_method?: string
          receive_start_at?: string | null
          receive_start_date?: string | null
          receive_start_precision?: string
          registration_path?: string | null
          auto_dedupe_key?: string | null
          merged_sources?: Json
          requirement_details?: Json
          requirement_logic?: string
          requirement_tags?: string[]
          result_at?: string | null
          result_date?: string | null
          result_end_date?: string | null
          result_precision?: string
          selectable_stores?: Json | null
          source_kind?: string
          source_urls?: string[]
          store_id?: string | null
          store_mode?: string
          unconfirmed_fields?: string[]
          updated_at?: string
          updated_by_profile_id?: string | null
          valid_until_date?: string | null
          verification_text?: string
        }
        Relationships: [
          {
            foreignKeyName: "lotteries_campaign_id_household_id_fkey"
            columns: ["campaign_id", "household_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "lotteries_chain_id_household_id_fkey"
            columns: ["chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chains"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "lotteries_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lotteries_store_id_household_id_fkey"
            columns: ["store_id", "household_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "lotteries_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      lottery_import_history: {
        Row: {
          application_count: number
          created_at: string
          created_count: number
          details: Json
          file_name: string
          file_sha256: string
          fingerprint: string
          household_id: string
          id: string
          imported_by_profile_id: string | null
          unchanged_count: number
          updated_count: number
        }
        Insert: {
          application_count?: number
          created_at?: string
          created_count?: number
          details?: Json
          file_name: string
          file_sha256: string
          fingerprint: string
          household_id: string
          id?: string
          imported_by_profile_id?: string | null
          unchanged_count?: number
          updated_count?: number
        }
        Update: {
          application_count?: number
          created_at?: string
          created_count?: number
          details?: Json
          file_name?: string
          file_sha256?: string
          fingerprint?: string
          household_id?: string
          id?: string
          imported_by_profile_id?: string | null
          unchanged_count?: number
          updated_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "lottery_import_history_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lottery_import_history_imported_by_profile_id_household_id_fkey"
            columns: ["imported_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      lottery_items: {
        Row: {
          created_at: string
          household_id: string
          id: string
          lottery_id: string
          product_id: string
          quantity: number
          unit: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          created_at?: string
          household_id: string
          id?: string
          lottery_id: string
          product_id: string
          quantity: number
          unit: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          created_at?: string
          household_id?: string
          id?: string
          lottery_id?: string
          product_id?: string
          quantity?: number
          unit?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lottery_items_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lottery_items_lottery_id_household_id_fkey"
            columns: ["lottery_id", "household_id"]
            isOneToOne: false
            referencedRelation: "lotteries"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "lottery_items_product_id_household_id_fkey"
            columns: ["product_id", "household_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "lottery_items_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      lottery_management: {
        Row: {
          created_at: string
          household_id: string
          is_managed: boolean
          lottery_id: string
          managed_at: string | null
          managed_source: string
          reviewed_at: string | null
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          created_at?: string
          household_id: string
          is_managed?: boolean
          lottery_id: string
          managed_at?: string | null
          managed_source?: string
          reviewed_at?: string | null
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          created_at?: string
          household_id?: string
          is_managed?: boolean
          lottery_id?: string
          managed_at?: string | null
          managed_source?: string
          reviewed_at?: string | null
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lottery_management_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lottery_management_lottery_id_household_id_fkey"
            columns: ["lottery_id", "household_id"]
            isOneToOne: false
            referencedRelation: "lotteries"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "lottery_management_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      management_counters: {
        Row: {
          household_id: string
          kind: string
          last_value: number
        }
        Insert: {
          household_id: string
          kind: string
          last_value?: number
        }
        Update: {
          household_id?: string
          kind?: string
          last_value?: number
        }
        Relationships: [
          {
            foreignKeyName: "management_counters_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      market_status: {
        Row: {
          buyback_ok: boolean
          checked_at: string
          household_id: string
          id: string
          reason: string
          sale_ok: boolean
          status: string
          subject: string
          subject_id: string
        }
        Insert: {
          buyback_ok?: boolean
          checked_at?: string
          household_id: string
          id?: string
          reason?: string
          sale_ok?: boolean
          status: string
          subject: string
          subject_id: string
        }
        Update: {
          buyback_ok?: boolean
          checked_at?: string
          household_id?: string
          id?: string
          reason?: string
          sale_ok?: boolean
          status?: string
          subject?: string
          subject_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "market_status_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      market_update_runs: {
        Row: {
          created_at: string
          csv_rows: number | null
          error_kind: string | null
          error_message: string
          household_id: string
          id: string
          ok: boolean
          source: string
          summary: Json
        }
        Insert: {
          created_at?: string
          csv_rows?: number | null
          error_kind?: string | null
          error_message?: string
          household_id: string
          id?: string
          ok: boolean
          source?: string
          summary?: Json
        }
        Update: {
          created_at?: string
          csv_rows?: number | null
          error_kind?: string | null
          error_message?: string
          household_id?: string
          id?: string
          ok?: boolean
          source?: string
          summary?: Json
        }
        Relationships: [
          {
            foreignKeyName: "market_update_runs_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      master_import_history: {
        Row: {
          composition_count: number
          created_at: string
          created_count: number
          details: Json
          file_name: string
          file_sha256: string
          fingerprint: string
          household_id: string
          id: string
          imported_by_profile_id: string | null
          kind: string
          unchanged_count: number
          updated_count: number
        }
        Insert: {
          composition_count?: number
          created_at?: string
          created_count?: number
          details?: Json
          file_name: string
          file_sha256: string
          fingerprint: string
          household_id: string
          id?: string
          imported_by_profile_id?: string | null
          kind: string
          unchanged_count?: number
          updated_count?: number
        }
        Update: {
          composition_count?: number
          created_at?: string
          created_count?: number
          details?: Json
          file_name?: string
          file_sha256?: string
          fingerprint?: string
          household_id?: string
          id?: string
          imported_by_profile_id?: string | null
          kind?: string
          unchanged_count?: number
          updated_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "master_import_history_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "master_import_history_imported_by_profile_id_household_id_fkey"
            columns: ["imported_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      member_numbers: {
        Row: {
          chain_id: string | null
          created_at: string
          household_id: string
          label: string
          id: string
          member_no: string
          note: string
          profile_id: string
          updated_at: string
        }
        Insert: {
          chain_id?: string | null
          created_at?: string
          household_id: string
          id?: string
          label?: string
          member_no: string
          note?: string
          profile_id: string
          updated_at?: string
        }
        Update: {
          chain_id?: string | null
          created_at?: string
          household_id?: string
          label?: string
          id?: string
          member_no?: string
          note?: string
          profile_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "member_numbers_chain_id_household_id_fkey"
            columns: ["chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chains"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "member_numbers_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "member_numbers_profile_id_household_id_fkey"
            columns: ["profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      muse_api_tokens: {
        Row: {
          created_at: string
          created_by: string | null
          expires_at: string | null
          household_id: string
          id: string
          label: string
          last_used_at: string | null
          revoked_at: string | null
          scopes: string[]
          token_hash: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          expires_at?: string | null
          household_id: string
          id?: string
          label: string
          last_used_at?: string | null
          revoked_at?: string | null
          scopes?: string[]
          token_hash: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          expires_at?: string | null
          household_id?: string
          id?: string
          label?: string
          last_used_at?: string | null
          revoked_at?: string | null
          scopes?: string[]
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "muse_api_tokens_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      muse_intake_batches: {
        Row: {
          batch_id: string
          created_at: string
          household_id: string
          id: string
          idempotency_key: string
          request_hash: string
          result_summary: Json
        }
        Insert: {
          batch_id: string
          created_at?: string
          household_id: string
          id?: string
          idempotency_key: string
          request_hash: string
          result_summary?: Json
        }
        Update: {
          batch_id?: string
          created_at?: string
          household_id?: string
          id?: string
          idempotency_key?: string
          request_hash?: string
          result_summary?: Json
        }
        Relationships: [
          {
            foreignKeyName: "muse_intake_batches_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      muse_intake_settings: {
        Row: {
          auto_register_enabled: boolean
          household_id: string
          intake_enabled: boolean
          stage: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          auto_register_enabled?: boolean
          household_id: string
          intake_enabled?: boolean
          stage?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          auto_register_enabled?: boolean
          household_id?: string
          intake_enabled?: boolean
          stage?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "muse_intake_settings_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: true
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_cron_calls: {
        Row: {
          called_at: string
          error_msg: string | null
          harvested_at: string | null
          id: number
          job: string
          request_id: number | null
          status_code: number | null
        }
        Insert: {
          called_at?: string
          error_msg?: string | null
          harvested_at?: string | null
          id?: never
          job?: string
          request_id?: number | null
          status_code?: number | null
        }
        Update: {
          called_at?: string
          error_msg?: string | null
          harvested_at?: string | null
          id?: never
          job?: string
          request_id?: number | null
          status_code?: number | null
        }
        Relationships: []
      }
      notification_deliveries: {
        Row: {
          application_id: string | null
          attempts: number
          created_at: string
          error_code: string | null
          household_id: string
          id: string
          lottery_id: string | null
          profile_id: string
          sent_at: string | null
          status: string
          trigger_key: string
          type: string
        }
        Insert: {
          application_id?: string | null
          attempts?: number
          created_at?: string
          error_code?: string | null
          household_id: string
          id?: string
          lottery_id?: string | null
          profile_id: string
          sent_at?: string | null
          status: string
          trigger_key: string
          type: string
        }
        Update: {
          application_id?: string | null
          attempts?: number
          created_at?: string
          error_code?: string | null
          household_id?: string
          id?: string
          lottery_id?: string | null
          profile_id?: string
          sent_at?: string | null
          status?: string
          trigger_key?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_deliveries_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_deliveries_profile_id_household_id_fkey"
            columns: ["profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      notification_job_runs: {
        Row: {
          duplicates: number | null
          duration_ms: number | null
          error_code: string | null
          failed: number | null
          finished_at: string | null
          id: string
          no_device: number | null
          planned: number | null
          sent: number | null
          started_at: string
          status: string
          suppressed: number | null
          trigger: string
        }
        Insert: {
          duplicates?: number | null
          duration_ms?: number | null
          error_code?: string | null
          failed?: number | null
          finished_at?: string | null
          id?: string
          no_device?: number | null
          planned?: number | null
          sent?: number | null
          started_at?: string
          status?: string
          suppressed?: number | null
          trigger?: string
        }
        Update: {
          duplicates?: number | null
          duration_ms?: number | null
          error_code?: string | null
          failed?: number | null
          finished_at?: string | null
          id?: string
          no_device?: number | null
          planned?: number | null
          sent?: number | null
          started_at?: string
          status?: string
          suppressed?: number | null
          trigger?: string
        }
        Relationships: []
      }
      notification_settings: {
        Row: {
          created_at: string
          date_only_policy: string
          deadline_offsets_min: number[]
          eligibility_expiry_days: number
          enabled: boolean
          household_id: string
          id: string
          morning_time: string
          procedure_enabled: boolean
          procedure_lead_hours: number[]
          profile_id: string
          result_enabled: boolean
          result_reminder_hours: number[]
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          created_at?: string
          date_only_policy?: string
          deadline_offsets_min?: number[]
          eligibility_expiry_days?: number
          enabled?: boolean
          household_id: string
          id?: string
          morning_time?: string
          procedure_enabled?: boolean
          procedure_lead_hours?: number[]
          profile_id: string
          result_enabled?: boolean
          result_reminder_hours?: number[]
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          created_at?: string
          date_only_policy?: string
          deadline_offsets_min?: number[]
          eligibility_expiry_days?: number
          enabled?: boolean
          household_id?: string
          id?: string
          morning_time?: string
          procedure_enabled?: boolean
          procedure_lead_hours?: number[]
          profile_id?: string
          result_enabled?: boolean
          result_reminder_hours?: number[]
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "notification_settings_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_settings_profile_id_household_id_fkey"
            columns: ["profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "notification_settings_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      opening_records: {
        Row: {
          amount_yen: number | null
          archived_at: string | null
          created_at: string
          created_by_profile_id: string | null
          household_id: string
          id: string
          label: string
          note: string
          op_id: string | null
          opened_on: string
          product_id: string | null
          profile_id: string | null
          purchase_item_id: string | null
          quantity: number
          unit: string
          updated_at: string
        }
        Insert: {
          amount_yen?: number | null
          archived_at?: string | null
          created_at?: string
          created_by_profile_id?: string | null
          household_id: string
          id?: string
          label?: string
          note?: string
          op_id?: string | null
          opened_on: string
          product_id?: string | null
          profile_id?: string | null
          purchase_item_id?: string | null
          quantity: number
          unit: string
          updated_at?: string
        }
        Update: {
          amount_yen?: number | null
          archived_at?: string | null
          created_at?: string
          created_by_profile_id?: string | null
          household_id?: string
          id?: string
          label?: string
          note?: string
          op_id?: string | null
          opened_on?: string
          product_id?: string | null
          profile_id?: string | null
          purchase_item_id?: string | null
          quantity?: number
          unit?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "opening_records_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opening_records_product_id_household_id_fkey"
            columns: ["product_id", "household_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "opening_records_profile_id_household_id_fkey"
            columns: ["profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "opening_records_purchase_item_id_household_id_fkey"
            columns: ["purchase_item_id", "household_id"]
            isOneToOne: false
            referencedRelation: "purchase_items"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      product_aliases: {
        Row: {
          alias: string
          created_at: string
          household_id: string
          id: string
          normalized_alias: string
          product_id: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          alias: string
          created_at?: string
          household_id: string
          id?: string
          normalized_alias: string
          product_id: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          alias?: string
          created_at?: string
          household_id?: string
          id?: string
          normalized_alias?: string
          product_id?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "product_aliases_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_aliases_product_id_household_id_fkey"
            columns: ["product_id", "household_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "product_aliases_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      product_images: {
        Row: {
          content_box: Json | null
          created_at: string
          display_scale: number
          height: number | null
          household_id: string
          id: string
          kind: string
          offset_x: number
          offset_y: number
          product_id: string
          sha256: string
          source: string
          storage_path: string
          thumb_path: string | null
          updated_at: string
          updated_by_profile_id: string | null
          width: number | null
        }
        Insert: {
          content_box?: Json | null
          created_at?: string
          display_scale?: number
          height?: number | null
          household_id: string
          id?: string
          kind: string
          offset_x?: number
          offset_y?: number
          product_id: string
          sha256: string
          source?: string
          storage_path: string
          thumb_path?: string | null
          updated_at?: string
          updated_by_profile_id?: string | null
          width?: number | null
        }
        Update: {
          content_box?: Json | null
          created_at?: string
          display_scale?: number
          height?: number | null
          household_id?: string
          id?: string
          kind?: string
          offset_x?: number
          offset_y?: number
          product_id?: string
          sha256?: string
          source?: string
          storage_path?: string
          thumb_path?: string | null
          updated_at?: string
          updated_by_profile_id?: string | null
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "product_images_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_images_product_id_household_id_fkey"
            columns: ["product_id", "household_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "product_images_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      product_merge_history: {
        Row: {
          counts: Json
          from_code: string
          from_name: string
          from_product_id: string
          household_id: string
          id: string
          into_name: string
          into_product_id: string
          merged_at: string
          merged_by_profile_id: string | null
        }
        Insert: {
          counts?: Json
          from_code?: string
          from_name?: string
          from_product_id: string
          household_id: string
          id?: string
          into_name?: string
          into_product_id: string
          merged_at?: string
          merged_by_profile_id?: string | null
        }
        Update: {
          counts?: Json
          from_code?: string
          from_name?: string
          from_product_id?: string
          household_id?: string
          id?: string
          into_name?: string
          into_product_id?: string
          merged_at?: string
          merged_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "product_merge_history_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      product_prices: {
        Row: {
          amount_yen: number
          created_at: string
          household_id: string
          id: string
          product_id: string
          unit: string
          updated_at: string
          updated_by_profile_id: string | null
          valid_from: string
          valid_to: string | null
        }
        Insert: {
          amount_yen: number
          created_at?: string
          household_id: string
          id?: string
          product_id: string
          unit: string
          updated_at?: string
          updated_by_profile_id?: string | null
          valid_from: string
          valid_to?: string | null
        }
        Update: {
          amount_yen?: number
          created_at?: string
          household_id?: string
          id?: string
          product_id?: string
          unit?: string
          updated_at?: string
          updated_by_profile_id?: string | null
          valid_from?: string
          valid_to?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "product_prices_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_prices_product_id_household_id_fkey"
            columns: ["product_id", "household_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "product_prices_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      product_set_items: {
        Row: {
          component_product_id: string
          created_at: string
          household_id: string
          id: string
          quantity: number
          set_product_id: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          component_product_id: string
          created_at?: string
          household_id: string
          id?: string
          quantity?: number
          set_product_id: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          component_product_id?: string
          created_at?: string
          household_id?: string
          id?: string
          quantity?: number
          set_product_id?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "product_set_items_component_product_id_household_id_fkey"
            columns: ["component_product_id", "household_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "product_set_items_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_set_items_set_product_id_household_id_fkey"
            columns: ["set_product_id", "household_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "product_set_items_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      products: {
        Row: {
          archived_at: string | null
          box_image_ref: string | null
          category: string
          created_at: string
          household_id: string
          id: string
          image_url: string | null
          is_provisional: boolean
          list_price_box: number | null
          list_price_pack: number | null
          list_price_unit: number | null
          management_no: string | null
          manual_override_fields: string[]
          memo: string | null
          official_name: string
          pack_image_ref: string | null
          packs_per_box: number | null
          product_code: string | null
          product_code_kind: string | null
          product_group: string | null
          product_kind: string | null
          release_date: string | null
          sales_form: string | null
          source_url: string | null
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          archived_at?: string | null
          box_image_ref?: string | null
          category?: string
          created_at?: string
          household_id: string
          id?: string
          image_url?: string | null
          is_provisional?: boolean
          list_price_box?: number | null
          list_price_pack?: number | null
          list_price_unit?: number | null
          management_no?: string | null
          manual_override_fields?: string[]
          memo?: string | null
          official_name: string
          pack_image_ref?: string | null
          packs_per_box?: number | null
          product_code?: string | null
          product_code_kind?: string | null
          product_group?: string | null
          product_kind?: string | null
          release_date?: string | null
          sales_form?: string | null
          source_url?: string | null
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          archived_at?: string | null
          box_image_ref?: string | null
          category?: string
          created_at?: string
          household_id?: string
          id?: string
          image_url?: string | null
          is_provisional?: boolean
          list_price_box?: number | null
          list_price_pack?: number | null
          list_price_unit?: number | null
          management_no?: string | null
          manual_override_fields?: string[]
          memo?: string | null
          official_name?: string
          pack_image_ref?: string | null
          packs_per_box?: number | null
          product_code?: string | null
          product_code_kind?: string | null
          product_group?: string | null
          product_kind?: string | null
          release_date?: string | null
          sales_form?: string | null
          source_url?: string | null
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "products_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      profile_settings: {
        Row: {
          created_at: string
          household_id: string
          profile_id: string
          settings: Json
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          created_at?: string
          household_id: string
          profile_id: string
          settings?: Json
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          created_at?: string
          household_id?: string
          profile_id?: string
          settings?: Json
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "profile_settings_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profile_settings_profile_id_household_id_fkey"
            columns: ["profile_id", "household_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "profile_settings_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      profile_target_rules: {
        Row: {
          chain_id: string
          created_at: string
          household_id: string
          id: string
          mode: string
          profile_id: string
          store_id: string | null
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          chain_id: string
          created_at?: string
          household_id: string
          id?: string
          mode: string
          profile_id: string
          store_id?: string | null
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          chain_id?: string
          created_at?: string
          household_id?: string
          id?: string
          mode?: string
          profile_id?: string
          store_id?: string | null
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "profile_target_rules_chain_id_household_id_fkey"
            columns: ["chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chains"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "profile_target_rules_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profile_target_rules_profile_id_household_id_fkey"
            columns: ["profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "profile_target_rules_store_fk"
            columns: ["store_id", "chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id", "chain_id", "household_id"]
          },
          {
            foreignKeyName: "profile_target_rules_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      profiles: {
        Row: {
          active: boolean
          color: string
          color_hex: string | null
          created_at: string
          household_id: string
          icon_mark: string
          id: string
          initial: string
          is_admin: boolean
          kind: string
          label: string
          main_profile_id: string | null
          notify_recipient_ids: string[] | null
          sort_order: number
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          active?: boolean
          color?: string
          color_hex?: string | null
          created_at?: string
          household_id: string
          icon_mark?: string
          id?: string
          initial: string
          is_admin?: boolean
          kind?: string
          label: string
          main_profile_id?: string | null
          notify_recipient_ids?: string[] | null
          sort_order?: number
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          active?: boolean
          color?: string
          color_hex?: string | null
          created_at?: string
          household_id?: string
          icon_mark?: string
          id?: string
          initial?: string
          is_admin?: boolean
          kind?: string
          label?: string
          main_profile_id?: string | null
          notify_recipient_ids?: string[] | null
          sort_order?: number
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "profiles_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_main_link_fk"
            columns: ["main_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "profiles_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      purchase_items: {
        Row: {
          amount_paid: number | null
          created_at: string
          household_id: string
          id: string
          lottery_item_id: string | null
          product_id: string | null
          product_label: string | null
          purchase_id: string
          quantity: number
          unit: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          amount_paid?: number | null
          created_at?: string
          household_id: string
          id?: string
          lottery_item_id?: string | null
          product_id?: string | null
          product_label?: string | null
          purchase_id: string
          quantity: number
          unit: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          amount_paid?: number | null
          created_at?: string
          household_id?: string
          id?: string
          lottery_item_id?: string | null
          product_id?: string | null
          product_label?: string | null
          purchase_id?: string
          quantity?: number
          unit?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "purchase_items_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_items_lottery_item_id_household_id_fkey"
            columns: ["lottery_item_id", "household_id"]
            isOneToOne: false
            referencedRelation: "lottery_items"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "purchase_items_product_id_household_id_fkey"
            columns: ["product_id", "household_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "purchase_items_purchase_id_household_id_fkey"
            columns: ["purchase_id", "household_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "purchase_items_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      purchases: {
        Row: {
          application_id: string | null
          archived_at: string | null
          buyer_profile_id: string | null
          category: string
          chain_id: string | null
          channel: string
          created_at: string
          household_id: string
          id: string
          note: string
          purchased_at: string | null
          purchased_date: string | null
          record_kind: string
          source_kind: string
          store_id: string | null
          store_label: string | null
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          application_id?: string | null
          archived_at?: string | null
          buyer_profile_id?: string | null
          category?: string
          chain_id?: string | null
          channel?: string
          created_at?: string
          household_id: string
          id?: string
          note?: string
          purchased_at?: string | null
          purchased_date?: string | null
          record_kind?: string
          source_kind?: string
          store_id?: string | null
          store_label?: string | null
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          application_id?: string | null
          archived_at?: string | null
          buyer_profile_id?: string | null
          category?: string
          chain_id?: string | null
          channel?: string
          created_at?: string
          household_id?: string
          id?: string
          note?: string
          purchased_at?: string | null
          purchased_date?: string | null
          record_kind?: string
          source_kind?: string
          store_id?: string | null
          store_label?: string | null
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "purchases_application_id_household_id_fkey"
            columns: ["application_id", "household_id"]
            isOneToOne: false
            referencedRelation: "applications"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "purchases_buyer_profile_id_household_id_fkey"
            columns: ["buyer_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "purchases_chain_fk"
            columns: ["chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chains"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "purchases_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchases_store_id_household_id_fkey"
            columns: ["store_id", "household_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "purchases_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          device_label: string
          enabled: boolean
          endpoint: string
          failure_count: number
          household_id: string
          id: string
          last_seen_at: string
          p256dh: string
          profile_id: string
          updated_at: string
        }
        Insert: {
          auth: string
          created_at?: string
          device_label?: string
          enabled?: boolean
          endpoint: string
          failure_count?: number
          household_id: string
          id?: string
          last_seen_at?: string
          p256dh: string
          profile_id: string
          updated_at?: string
        }
        Update: {
          auth?: string
          created_at?: string
          device_label?: string
          enabled?: boolean
          endpoint?: string
          failure_count?: number
          household_id?: string
          id?: string
          last_seen_at?: string
          p256dh?: string
          profile_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "push_subscriptions_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "push_subscriptions_profile_id_household_id_fkey"
            columns: ["profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      sales: {
        Row: {
          amount: number
          archived_at: string | null
          box_state: string | null
          cost_amount: number | null
          cost_purchase_item_id: string | null
          cost_quantity: number | null
          created_at: string
          fee: number
          household_id: string
          id: string
          memo: string
          platform: string
          product_id: string | null
          product_label: string | null
          quantity: number
          seller_profile_id: string
          shipping: number
          sold_on: string
          unit: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          amount: number
          archived_at?: string | null
          box_state?: string | null
          cost_amount?: number | null
          cost_purchase_item_id?: string | null
          cost_quantity?: number | null
          created_at?: string
          fee?: number
          household_id: string
          id?: string
          memo?: string
          platform?: string
          product_id?: string | null
          product_label?: string | null
          quantity: number
          seller_profile_id: string
          shipping?: number
          sold_on: string
          unit?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          amount?: number
          archived_at?: string | null
          box_state?: string | null
          cost_amount?: number | null
          cost_purchase_item_id?: string | null
          cost_quantity?: number | null
          created_at?: string
          fee?: number
          household_id?: string
          id?: string
          memo?: string
          platform?: string
          product_id?: string | null
          product_label?: string | null
          quantity?: number
          seller_profile_id?: string
          shipping?: number
          sold_on?: string
          unit?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sales_cost_purchase_item_id_household_id_fkey"
            columns: ["cost_purchase_item_id", "household_id"]
            isOneToOne: false
            referencedRelation: "purchase_items"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "sales_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_product_id_household_id_fkey"
            columns: ["product_id", "household_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "sales_seller_profile_id_household_id_fkey"
            columns: ["seller_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "sales_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      service_accounts: {
        Row: {
          account_label: string
          active: boolean
          chain_id: string
          created_at: string
          household_id: string
          id: string
          identity_id: string
          managed_by_profile_id: string
          membership_state: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          account_label: string
          active?: boolean
          chain_id: string
          created_at?: string
          household_id: string
          id?: string
          identity_id: string
          managed_by_profile_id: string
          membership_state?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          account_label?: string
          active?: boolean
          chain_id?: string
          created_at?: string
          household_id?: string
          id?: string
          identity_id?: string
          managed_by_profile_id?: string
          membership_state?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "service_accounts_chain_id_household_id_fkey"
            columns: ["chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chains"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "service_accounts_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "service_accounts_identity_id_household_id_fkey"
            columns: ["identity_id", "household_id"]
            isOneToOne: false
            referencedRelation: "identities"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "service_accounts_managed_by_profile_id_household_id_fkey"
            columns: ["managed_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "service_accounts_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      skip_rule_exceptions: {
        Row: {
          created_at: string
          household_id: string
          id: string
          lottery_id: string
          skip_rule_id: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          created_at?: string
          household_id: string
          id?: string
          lottery_id: string
          skip_rule_id: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          created_at?: string
          household_id?: string
          id?: string
          lottery_id?: string
          skip_rule_id?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "skip_rule_exceptions_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "skip_rule_exceptions_lottery_id_household_id_fkey"
            columns: ["lottery_id", "household_id"]
            isOneToOne: false
            referencedRelation: "lotteries"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "skip_rule_exceptions_skip_rule_id_household_id_fkey"
            columns: ["skip_rule_id", "household_id"]
            isOneToOne: false
            referencedRelation: "skip_rules"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "skip_rule_exceptions_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      skip_rules: {
        Row: {
          chain_id: string | null
          created_at: string
          household_id: string
          id: string
          lottery_id: string | null
          profile_id: string
          scope_type: string
          store_id: string | null
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          chain_id?: string | null
          created_at?: string
          household_id: string
          id?: string
          lottery_id?: string | null
          profile_id: string
          scope_type: string
          store_id?: string | null
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          chain_id?: string | null
          created_at?: string
          household_id?: string
          id?: string
          lottery_id?: string | null
          profile_id?: string
          scope_type?: string
          store_id?: string | null
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "skip_rules_chain_id_household_id_fkey"
            columns: ["chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chains"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "skip_rules_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "skip_rules_lottery_id_household_id_fkey"
            columns: ["lottery_id", "household_id"]
            isOneToOne: false
            referencedRelation: "lotteries"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "skip_rules_profile_id_household_id_fkey"
            columns: ["profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "skip_rules_store_id_household_id_fkey"
            columns: ["store_id", "household_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "skip_rules_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      store_aliases: {
        Row: {
          alias: string
          created_at: string
          household_id: string
          id: string
          normalized_alias: string
          store_id: string
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          alias: string
          created_at?: string
          household_id: string
          id?: string
          normalized_alias: string
          store_id: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          alias?: string
          created_at?: string
          household_id?: string
          id?: string
          normalized_alias?: string
          store_id?: string
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "store_aliases_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "store_aliases_store_id_household_id_fkey"
            columns: ["store_id", "household_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "store_aliases_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      store_trip_distances: {
        Row: {
          chain_id: string
          household_id: string
          id: string
          one_way_km: number
          store_id: string | null
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          chain_id: string
          household_id: string
          id?: string
          one_way_km: number
          store_id?: string | null
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          chain_id?: string
          household_id?: string
          id?: string
          one_way_km?: number
          store_id?: string | null
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "store_trip_distances_chain_id_household_id_fkey"
            columns: ["chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chains"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "store_trip_distances_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "store_trip_distances_store_id_household_id_fkey"
            columns: ["store_id", "household_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      stores: {
        Row: {
          address_optional: string
          apply_method: string | null
          archived_at: string | null
          chain_id: string
          created_at: string
          geo_address: string | null
          geo_attempts: number
          geo_checked_at: string | null
          geo_error: string | null
          geo_status: string
          household_id: string
          id: string
          is_provisional: boolean
          latitude: number | null
          location_review_needed: boolean
          longitude: number | null
          management_no: string | null
          memo: string
          name: string
          nearest_station: string
          operation_source: string
          operation_verified_at: string | null
          parking_memo: string
          prefecture: string
          receive_method: string | null
          round_trip_fare: number | null
          sales_kind: string
          store_url: string | null
          updated_at: string
          updated_by_profile_id: string | null
        }
        Insert: {
          address_optional?: string
          apply_method?: string | null
          archived_at?: string | null
          chain_id: string
          created_at?: string
          geo_address?: string | null
          geo_attempts?: number
          geo_checked_at?: string | null
          geo_error?: string | null
          geo_status?: string
          household_id: string
          id?: string
          is_provisional?: boolean
          latitude?: number | null
          location_review_needed?: boolean
          longitude?: number | null
          management_no?: string | null
          memo?: string
          name: string
          nearest_station?: string
          operation_source?: string
          operation_verified_at?: string | null
          parking_memo?: string
          prefecture?: string
          receive_method?: string | null
          round_trip_fare?: number | null
          sales_kind?: string
          store_url?: string | null
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Update: {
          address_optional?: string
          apply_method?: string | null
          archived_at?: string | null
          chain_id?: string
          created_at?: string
          geo_address?: string | null
          geo_attempts?: number
          geo_checked_at?: string | null
          geo_error?: string | null
          geo_status?: string
          household_id?: string
          id?: string
          is_provisional?: boolean
          latitude?: number | null
          location_review_needed?: boolean
          longitude?: number | null
          management_no?: string | null
          memo?: string
          name?: string
          nearest_station?: string
          operation_source?: string
          operation_verified_at?: string | null
          parking_memo?: string
          prefecture?: string
          receive_method?: string | null
          round_trip_fare?: number | null
          sales_kind?: string
          store_url?: string | null
          updated_at?: string
          updated_by_profile_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "stores_chain_id_household_id_fkey"
            columns: ["chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chains"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "stores_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stores_updated_by_profile_id_household_id_fkey"
            columns: ["updated_by_profile_id", "household_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      x_account_identities: {
        Row: {
          basis: string
          chain_id: string | null
          chain_name: string
          checked_at: string
          created_at: string
          display_name: string
          household_id: string
          id: string
          prefecture: string
          store_id: string | null
          store_name: string
          username: string
          x_user_id: string | null
        }
        Insert: {
          basis: string
          chain_id?: string | null
          chain_name?: string
          checked_at?: string
          created_at?: string
          display_name?: string
          household_id: string
          id?: string
          prefecture?: string
          store_id?: string | null
          store_name?: string
          username: string
          x_user_id?: string | null
        }
        Update: {
          basis?: string
          chain_id?: string | null
          chain_name?: string
          checked_at?: string
          created_at?: string
          display_name?: string
          household_id?: string
          id?: string
          prefecture?: string
          store_id?: string | null
          store_name?: string
          username?: string
          x_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "x_account_identities_chain_id_household_id_fkey"
            columns: ["chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chains"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "x_account_identities_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "x_account_identities_store_id_household_id_fkey"
            columns: ["store_id", "household_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      x_account_links: {
        Row: {
          chain_id: string | null
          created_at: string
          created_by_profile_id: string | null
          household_id: string
          id: string
          note: string
          role: string
          store_id: string | null
          username: string
        }
        Insert: {
          chain_id?: string | null
          created_at?: string
          created_by_profile_id?: string | null
          household_id: string
          id?: string
          note?: string
          role: string
          store_id?: string | null
          username: string
        }
        Update: {
          chain_id?: string | null
          created_at?: string
          created_by_profile_id?: string | null
          household_id?: string
          id?: string
          note?: string
          role?: string
          store_id?: string | null
          username?: string
        }
        Relationships: [
          {
            foreignKeyName: "x_account_links_chain_id_household_id_fkey"
            columns: ["chain_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chains"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "x_account_links_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "x_account_links_store_id_household_id_fkey"
            columns: ["store_id", "household_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id", "household_id"]
          },
        ]
      }
      x_bookmark_links: {
        Row: {
          auto_sync: boolean
          connected_by: string | null
          created_at: string
          household_id: string
          id: string
          initial_synced_at: string | null
          last_error: string
          last_sync_result: string
          last_synced_at: string | null
          lease_until: string | null
          newest_bookmark_id: string | null
          scopes: string[]
          status: string
          updated_at: string
          x_user_id: string
          x_username: string
        }
        Insert: {
          auto_sync?: boolean
          connected_by?: string | null
          created_at?: string
          household_id: string
          id?: string
          initial_synced_at?: string | null
          last_error?: string
          last_sync_result?: string
          last_synced_at?: string | null
          lease_until?: string | null
          newest_bookmark_id?: string | null
          scopes?: string[]
          status?: string
          updated_at?: string
          x_user_id: string
          x_username: string
        }
        Update: {
          auto_sync?: boolean
          connected_by?: string | null
          created_at?: string
          household_id?: string
          id?: string
          initial_synced_at?: string | null
          last_error?: string
          last_sync_result?: string
          last_synced_at?: string | null
          lease_until?: string | null
          newest_bookmark_id?: string | null
          scopes?: string[]
          status?: string
          updated_at?: string
          x_user_id?: string
          x_username?: string
        }
        Relationships: [
          {
            foreignKeyName: "x_bookmark_links_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: true
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      x_bookmark_posts: {
        Row: {
          candidate_id: string | null
          created_at: string
          deadline_at: string | null
          display_name: string
          failure_kind: string | null
          first_seen_at: string
          household_id: string
          id: string
          last_attempt_at: string | null
          lottery_id: string | null
          next_retry_at: string | null
          popup_shown_at: string | null
          post_id: string
          post_url: string
          reason: string
          retry_count: number
          state: string
          summary: string
          supplement_note: string
          supplement_url: string | null
          supplemented_at: string | null
          updated_at: string
          user_closed_at: string | null
          user_closed_kind: string | null
          username: string
        }
        Insert: {
          candidate_id?: string | null
          created_at?: string
          deadline_at?: string | null
          display_name?: string
          failure_kind?: string | null
          first_seen_at?: string
          household_id: string
          id?: string
          last_attempt_at?: string | null
          lottery_id?: string | null
          next_retry_at?: string | null
          popup_shown_at?: string | null
          post_id: string
          post_url?: string
          reason?: string
          retry_count?: number
          state?: string
          summary?: string
          supplement_note?: string
          supplement_url?: string | null
          supplemented_at?: string | null
          updated_at?: string
          user_closed_at?: string | null
          user_closed_kind?: string | null
          username?: string
        }
        Update: {
          candidate_id?: string | null
          created_at?: string
          deadline_at?: string | null
          display_name?: string
          failure_kind?: string | null
          first_seen_at?: string
          household_id?: string
          id?: string
          last_attempt_at?: string | null
          lottery_id?: string | null
          next_retry_at?: string | null
          popup_shown_at?: string | null
          post_id?: string
          post_url?: string
          reason?: string
          retry_count?: number
          state?: string
          summary?: string
          supplement_note?: string
          supplement_url?: string | null
          supplemented_at?: string | null
          updated_at?: string
          user_closed_at?: string | null
          user_closed_kind?: string | null
          username?: string
        }
        Relationships: [
          {
            foreignKeyName: "x_bookmark_posts_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      x_oauth_states: {
        Row: {
          created_at: string
          expires_at: string
          household_id: string
          state_hash: string
          user_id: string
          verifier_enc: string
        }
        Insert: {
          created_at?: string
          expires_at: string
          household_id: string
          state_hash: string
          user_id: string
          verifier_enc: string
        }
        Update: {
          created_at?: string
          expires_at?: string
          household_id?: string
          state_hash?: string
          user_id?: string
          verifier_enc?: string
        }
        Relationships: [
          {
            foreignKeyName: "x_oauth_states_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      x_oauth_tokens: {
        Row: {
          access_token_enc: string
          expires_at: string
          link_id: string
          refresh_token_enc: string
          updated_at: string
        }
        Insert: {
          access_token_enc: string
          expires_at: string
          link_id: string
          refresh_token_enc?: string
          updated_at?: string
        }
        Update: {
          access_token_enc?: string
          expires_at?: string
          link_id?: string
          refresh_token_enc?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "x_oauth_tokens_link_id_fkey"
            columns: ["link_id"]
            isOneToOne: true
            referencedRelation: "x_bookmark_links"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      _repoint_store: {
        Args: { p_from: string; p_to: string }
        Returns: undefined
      }
      ack_travel_review: { Args: { p_actor: string }; Returns: undefined }
      apply_lottery_import: {
        Args: {
          p_actor: string
          p_file_name: string
          p_file_sha: string
          p_fingerprint: string
          p_ops: Json
          p_unchanged: number
        }
        Returns: Json
      }
      apply_master_import: {
        Args: {
          p_actor: string
          p_file_name: string
          p_file_sha: string
          p_fingerprint: string
          p_kind: string
          p_ops: Json
          p_unchanged: number
        }
        Returns: Json
      }
      bootstrap_household: { Args: never; Returns: string }
      box_add_manual: {
        Args: {
          p_acquired_on: string
          p_actor: string
          p_actual: number
          p_chain: string
          p_household: string
          p_market: number
          p_market_date: string
          p_market_source: string
          p_note: string
          p_op: string
          p_product: string
          p_qty: number
          p_state: string
          p_store: string
          p_store_label: string
        }
        Returns: string
      }
      box_adjust: {
        Args: {
          p_actor: string
          p_delta: number
          p_lot: string
          p_note?: string
          p_op: string
          p_state: string
        }
        Returns: undefined
      }
      box_apply_target: {
        Args: {
          p_actor: string
          p_item: string
          p_lot: string
          p_state: string
          p_target: number
        }
        Returns: undefined
      }
      box_balance: { Args: { p_lot: string; p_state: string }; Returns: number }
      box_import_purchase_item: {
        Args: { p_actor: string; p_item: string }
        Returns: string
      }
      box_open: {
        Args: {
          p_actor: string
          p_household: string
          p_note?: string
          p_op: string
          p_product: string
          p_qty: number
          p_state: string
        }
        Returns: undefined
      }
      box_reclassify: {
        Args: {
          p_actor: string
          p_from: string
          p_lot: string
          p_note?: string
          p_op: string
          p_qty: number
          p_to: string
        }
        Returns: undefined
      }
      box_revert_op: {
        Args: { p_actor: string; p_household: string; p_op: string }
        Returns: undefined
      }
      box_sync_allowed: {
        Args: { p_created: string; p_household: string }
        Returns: boolean
      }
      box_sync_purchase_item: {
        Args: {
          p_actor?: string
          p_delete?: boolean
          p_force?: boolean
          p_item: string
        }
        Returns: string
      }
      box_sync_sale: {
        Args: { p_actor?: string; p_sale: string }
        Returns: undefined
      }
      box_update_lot: {
        Args: {
          p_acquired_on: string
          p_actor: string
          p_actual: number
          p_lot: string
          p_market: number
          p_market_date: string
          p_market_source: string
          p_note: string
          p_store_label: string
        }
        Returns: undefined
      }
      bump_collection_stats: {
        Args: { p_day: string; p_delta: Json; p_household: string }
        Returns: undefined
      }
      chain_reference_counts: { Args: { p_id: string }; Returns: Json }
      claim_ai_job_items: {
        Args: { p_lease_secs?: number; p_limit: number }
        Returns: {
          attempts: number
          created_at: string
          dedupe_key: string | null
          error_code: string | null
          error_message: string | null
          finished_at: string | null
          household_id: string
          id: string
          image_paths: string[]
          job_id: string
          lease_until: string | null
          lottery_id: string | null
          position: number
          result: Json | null
          run_id: string | null
          source_kind: string
          source_text: string | null
          source_url: string | null
          started_at: string | null
          status: string
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "ai_job_items"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      claim_collection_jobs: {
        Args: {
          p_household: string
          p_lease_seconds?: number
          p_limit: number
          p_now?: string
          p_worker: string
        }
        Returns: {
          ai_calls: number
          analyzed_version: string | null
          attempts: number
          change_count: number
          completed_at: string | null
          content_hash: string | null
          cost_jpy: number
          created_at: string
          dedupe_key: string
          discovered_run_id: string | null
          draft: Json | null
          due_at: string | null
          fail_kind: string | null
          fetch_methods: string[]
          fetched_at: string
          hold_count: number
          household_id: string
          id: string
          job_state: string
          kind: string
          last_changed_at: string | null
          last_checked_at: string | null
          last_error: string | null
          last_good: Json | null
          lease_until: string | null
          list_hash: string | null
          locked_by: string | null
          lottery_id: string | null
          manual_reason: string
          manual_resolved_at: string | null
          manual_resolved_by: string | null
          manual_since: string | null
          manual_state: string | null
          memo_id: string | null
          next_run_at: string | null
          origin_host: string | null
          page_hash: string | null
          reasons: string[]
          resolved_at: string | null
          service_host: string | null
          source_id: string | null
          source_url: string | null
          started_at: string | null
          status: string
          title: string
          triage: string | null
          triage_reason: string
          x_post_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "collection_candidates"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      collect_cron_disable: { Args: never; Returns: boolean }
      collect_cron_enable: { Args: { p_schedule?: string }; Returns: number }
      collection_integrity: { Args: { p_household: string }; Returns: Json }
      copy_profile_settings: {
        Args: {
          p_actor: string
          p_from: string
          p_keys: string[]
          p_to: string
        }
        Returns: undefined
      }
      current_household_id: { Args: never; Returns: string }
      delete_chain: { Args: { p_id: string }; Returns: undefined }
      delete_product: { Args: { p_id: string }; Returns: undefined }
      ensure_profile_accounts: { Args: never; Returns: number }
      flex_ok: { Args: { d: string; p: string; t: string }; Returns: boolean }
      get_home_address: { Args: never; Returns: string }
      invoke_collect_worker: {
        Args: { p_secret?: string; p_url?: string }
        Returns: number
      }
      invoke_notify_job: {
        Args: { p_secret?: string; p_url?: string }
        Returns: number
      }
      is_household_member: { Args: { hid: string }; Returns: boolean }
      is_test_household: { Args: { hid: string }; Returns: boolean }
      log_settings_change: {
        Args: { p_actor: string; p_changed: string[]; p_household: string }
        Returns: undefined
      }
      mark_job_item_saved: {
        Args: { p_item: string; p_lottery: string }
        Returns: boolean
      }
      mark_purchased: {
        Args: { p_actor: string; p_application_id: string }
        Returns: undefined
      }
      merge_chain_masters: {
        Args: {
          p_actor: string
          p_execute?: boolean
          p_from: string
          p_into: string
        }
        Returns: Json
      }
      merge_chains: { Args: { p_from: string; p_into: string }; Returns: Json }
      merge_counts: { Args: { a: Json; b: Json }; Returns: Json }
      merge_products: {
        Args: {
          p_actor: string
          p_execute?: boolean
          p_from: string
          p_into: string
        }
        Returns: Json
      }
      next_management_no: {
        Args: { p_household: string; p_kind: string }
        Returns: string
      }
      norm_name: { Args: { s: string }; Returns: string }
      notification_cron_disable: { Args: never; Returns: boolean }
      notification_cron_enable: {
        Args: { p_schedule?: string }
        Returns: number
      }
      notification_job_status: {
        Args: never
        Returns: {
          last_run_at: string
          last_status: string
          last_success_at: string
          scheduled: boolean
        }[]
      }
      product_reference_counts: { Args: { p_id: string }; Returns: Json }
      purge_test_households: {
        Args: never
        Returns: {
          owner_email: string
          purged_household: string
        }[]
      }
      push_subscription_status: {
        Args: { p_endpoint: string }
        Returns: {
          enabled: boolean
          profile_id: string
        }[]
      }
      rebind_push_subscription: {
        Args: { p_endpoint: string; p_profile: string }
        Returns: boolean
      }
      record_box_receipt: {
        Args: {
          p_actor: string
          p_purchase_item_id: string
          p_received_on: string
          p_states: Json
        }
        Returns: undefined
      }
      refresh_ai_job: { Args: { p_job: string }; Returns: string }
      register_push_subscription: {
        Args: {
          p_auth: string
          p_endpoint: string
          p_label: string
          p_p256dh: string
          p_profile: string
        }
        Returns: undefined
      }
      release_ai_budget: { Args: { p_id: string }; Returns: undefined }
      remove_push_subscription: {
        Args: { p_endpoint: string }
        Returns: undefined
      }
      reserve_ai_budget: {
        Args: {
          p_budget_jpy: number
          p_est_jpy: number
          p_household: string
          p_month_cost_jpy: number
          p_ttl_seconds?: number
        }
        Returns: string
      }
      revert_fulfillment: {
        Args: { p_actor: string; p_application_id: string; p_to: string }
        Returns: undefined
      }
      save_ai_budget: {
        Args: { p_actor: string; p_budget: number; p_rate: number }
        Returns: undefined
      }
      save_card_with_holding: {
        Args: { p: Json; p_actor: string }
        Returns: string
      }
      save_home_location: {
        Args: {
          p_actor: string
          p_address: string
          p_lat: number
          p_lng: number
        }
        Returns: undefined
      }
      save_household_settings: {
        Args: {
          p_actor: string
          p_auto_ai: boolean
          p_bands: Json
          p_budget: number
          p_card_display: Json
        }
        Returns: undefined
      }
      save_lottery_tx: { Args: { p: Json; p_actor: string }; Returns: string }
      save_lottery_tx_as: {
        Args: { p: Json; p_actor: string; p_household: string }
        Returns: string
      }
      set_card_display_order: {
        Args: { p_cards: string[]; p_profile: string }
        Returns: number
      }
      set_applied_items: {
        Args: { p_actor: string; p_application_id: string; p_item_ids: string[] }
        Returns: undefined
      }
      set_item_results: {
        Args: { p_actor: string; p_application_id: string; p_results: Json }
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
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const
